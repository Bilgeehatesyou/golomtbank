-- Голомт банкны гүйлгээний системийн өгөгдлийн сангийн бүтэц (MySQL 8+)
-- ACID, double-entry ledger, idempotency, audit log бүхий бодит банкны загвар.
-- Ашиглах: mysql -u root -p transaction_db < schema.sql
-- эсвэл:      npm run init-db

SET NAMES utf8mb4;

-- =========================================================
-- ХЭРЭГЛЭГЧИД
-- =========================================================
CREATE TABLE IF NOT EXISTS users (
    id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    username      VARCHAR(50)  NOT NULL UNIQUE,
    phone         VARCHAR(20)  NULL UNIQUE,
    email         VARCHAR(120) NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role          ENUM('customer','teller','admin') NOT NULL DEFAULT 'customer',
    status        ENUM('active','locked','closed')  NOT NULL DEFAULT 'active',
    failed_logins INT UNSIGNED NOT NULL DEFAULT 0,
    last_login_at TIMESTAMP    NULL,
    created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =========================================================
-- ДАНС (account)
-- Бодит банкны дансны загвар: нэг хэрэглэгч олон данстай байж болно
-- (хадгаламж, харилцах, зээл, карт гэх мэт).
-- balance нь derived (сүүлийн ledger-ээс тооцоолж болно) боловч
-- latency-ээс болж материализован хадгалж, ledger ашиглана.
-- =========================================================
CREATE TABLE IF NOT EXISTS accounts (
    id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    account_number VARCHAR(34)   NOT NULL UNIQUE,    -- IBAN/BBAN форматтай нийцүүлнэ
    user_id        BIGINT UNSIGNED NOT NULL,
    account_type   ENUM('checking','savings','card','loan','escrow') NOT NULL DEFAULT 'checking',
    currency       CHAR(3)       NOT NULL,           -- ISO-4217
    balance        DECIMAL(20,4) NOT NULL DEFAULT 0, -- мөнгөн дүн
    status         ENUM('active','frozen','closed','dormant') NOT NULL DEFAULT 'active',
    daily_limit    DECIMAL(20,4) NOT NULL DEFAULT 1000000.00,
    per_tx_limit   DECIMAL(20,4) NOT NULL DEFAULT 100000.00,
    opened_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at      TIMESTAMP     NULL,
    version        INT UNSIGNED  NOT NULL DEFAULT 0, -- optimistic lock counter
    CONSTRAINT fk_accounts_user
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT chk_accounts_balance_nonneg
        CHECK (balance >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE INDEX idx_accounts_user        ON accounts(user_id);
CREATE INDEX idx_accounts_currency    ON accounts(currency);
CREATE INDEX idx_accounts_status      ON accounts(status);

-- =========================================================
-- ГҮЙЛГЭЭ (transactions) — атомик шилжүүлгийн ТОЛГОЙ
-- Нэг гүйлгээ нь олон ledger entry-тэй байж болно (одоо 2).
-- status нь PENDING -> COMPLETED/FAILED гэсэн lifecycle-тэй.
-- =========================================================
CREATE TABLE IF NOT EXISTS transactions (
    id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    reference        CHAR(36)     NOT NULL UNIQUE,   -- UUID v4, банкны reference
    user_id          BIGINT UNSIGNED NOT NULL,        -- гүйлгээг эхлүүлэгч
    sender_account_id   BIGINT UNSIGNED NOT NULL,
    receiver_account_id BIGINT UNSIGNED NOT NULL,
    amount           DECIMAL(20,4) NOT NULL,
    currency         CHAR(3)      NOT NULL,
    fee              DECIMAL(20,4) NOT NULL DEFAULT 0,
    description      VARCHAR(255) NOT NULL,
    status           ENUM('pending','completed','failed','reversed') NOT NULL DEFAULT 'pending',
    failure_reason   VARCHAR(255) NULL,
    idempotency_key  VARCHAR(80)  NULL,                -- client-side дахин илгээлтээс хамгаалах
    client_ip        VARCHAR(45)  NULL,
    user_agent       VARCHAR(255) NULL,
    created_at       TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    completed_at     TIMESTAMP(6) NULL,
    CONSTRAINT fk_tx_user     FOREIGN KEY (user_id)    REFERENCES users(id),
    CONSTRAINT fk_tx_sender   FOREIGN KEY (sender_account_id)   REFERENCES accounts(id),
    CONSTRAINT fk_tx_receiver FOREIGN KEY (receiver_account_id) REFERENCES accounts(id),
    CONSTRAINT chk_tx_amount_positive CHECK (amount > 0),
    CONSTRAINT chk_tx_sender_receiver_diff CHECK (sender_account_id <> receiver_account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE INDEX idx_tx_user_created      ON transactions(user_id, created_at DESC);
CREATE INDEX idx_tx_sender_created    ON transactions(sender_account_id, created_at DESC);
CREATE INDEX idx_tx_receiver_created  ON transactions(receiver_account_id, created_at DESC);
CREATE INDEX idx_tx_status            ON transactions(status);
CREATE INDEX idx_tx_currency          ON transactions(currency);
-- Idempotency: нэг user + key давхардахгүй. NULL key-уүд MySQL-ээр зөвшөөрөгдөнө.
CREATE UNIQUE INDEX uq_tx_user_idem ON transactions(user_id, idempotency_key);

-- =========================================================
-- DOUBLE-ENTRY LEDGER (account_ledger)
-- Бодит банк дахь шиг: debit/credit бүртгэл.
-- Бүх мөнгөн хөдөлгөөн энд бүртгэгдэнэ. Шилжүүлэг бүрд 2 мөр бичнэ.
-- running_balance нь шууд харах, forensic-д хэрэгтэй.
-- =========================================================
CREATE TABLE IF NOT EXISTS account_ledger (
    id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    transaction_id  BIGINT UNSIGNED NOT NULL,
    account_id      BIGINT UNSIGNED NOT NULL,
    entry_type      ENUM('debit','credit') NOT NULL,
    amount          DECIMAL(20,4) NOT NULL,           -- үргэлж эерэг
    currency        CHAR(3)       NOT NULL,
    balance_after   DECIMAL(20,4) NOT NULL,
    posted_at       TIMESTAMP(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_ledger_tx FOREIGN KEY (transaction_id) REFERENCES transactions(id),
    CONSTRAINT fk_ledger_ac FOREIGN KEY (account_id)     REFERENCES accounts(id),
    CONSTRAINT chk_ledger_amount_positive CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Ledger хайлт: дансны statement хэвлэх, хурдан авах.
CREATE INDEX idx_ledger_account_posted ON account_ledger(account_id, posted_at DESC);
CREATE INDEX idx_ledger_tx             ON account_ledger(transaction_id);

-- =========================================================
-- AUDIT LOG — хэн юу хийсэн (security / compliance)
-- =========================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT UNSIGNED NULL,
    action      VARCHAR(64)  NOT NULL,
    target      VARCHAR(120) NULL,
    meta        JSON         NULL,
    ip          VARCHAR(45)  NULL,
    user_agent  VARCHAR(255) NULL,
    created_at  TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE INDEX idx_audit_user_created  ON audit_logs(user_id, created_at DESC);
CREATE INDEX idx_audit_action        ON audit_logs(action);

-- =========================================================
-- OTP / 2FA (mock; бодит системд SMS/email provider холбоно)
-- =========================================================
CREATE TABLE IF NOT EXISTS otp_codes (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT UNSIGNED NOT NULL,
    purpose     ENUM('login','transfer','forgot') NOT NULL,
    code_hash   VARCHAR(255) NOT NULL,
    expires_at  TIMESTAMP    NOT NULL,
    used_at     TIMESTAMP    NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_otp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE INDEX idx_otp_user_purpose ON otp_codes(user_id, purpose);

-- =========================================================
-- RATE LIMIT (login brute-force хамгаалалт)
-- =========================================================
CREATE TABLE IF NOT EXISTS login_attempts (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    username    VARCHAR(50) NOT NULL,
    ip          VARCHAR(45) NOT NULL,
    success     TINYINT(1)  NOT NULL,
    created_at  TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE INDEX idx_login_attempts_user_time ON login_attempts(username, created_at DESC);
CREATE INDEX idx_login_attempts_ip_time   ON login_attempts(ip, created_at DESC);

-- =========================================================
-- САНАМЖ: session хүснэгтийг (`sessions`) express-mysql-session
-- сан анх ажиллах үедээ автоматаар үүсгэнэ (createDatabaseTable: true).
-- =========================================================
