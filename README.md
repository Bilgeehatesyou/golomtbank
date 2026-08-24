# Голомт Банк — Гүйлгээний систем (Transaction Web System)

Бодит банкны логик, атомик (ACID) шилжүүлэг, double-entry ledger, аудит, rate-limit зэрэгтэй
гүйлгээний веб систем. 100,000 хүн зэрэг ашиглахад төлөвлөгдсөн.

## Технологи

| Хэсэг          | Технологи                                                |
|----------------|----------------------------------------------------------|
| Backend        | Node.js (Express 4), ESM-free CommonJS                   |
| DB             | MySQL 8 (InnoDB, row-level lock, JSON, microsecond ts)   |
| Session        | `express-session` + `express-mysql-session`              |
| Нууц үг hash   | `bcryptjs` (cost factor 12)                              |
| Frontend       | Vanilla HTML/CSS/JS (framework ашиглаагүй)              |
| Бодит цагийн мэдээлэл | — (mock; webhook-ээр холбож болно)            |

## Бүтэц

```
golomtbank/
├── server.js                # Express app, session, route mounts
├── package.json
├── schema.sql               # Бүх DB schema (MySQL)
├── config/
│   ├── db.js                # MySQL pool (connection tuning)
│   └── init-db.js           # schema.sql ажиллуулж schema үүсгэнэ
├── middleware/
│   ├── auth.js              # requireAuth middleware
│   └── rateLimit.js         # login brute-force хамгаалалт
├── routes/
│   ├── auth.js              # /api/auth (register/login/logout/me)
│   ├── accounts.js          # /api/accounts (CRUD + statement)
│   └── transactions.js      # /api/transactions (шилжүүлэг, хайлт, summary)
├── services/
│   └── transferService.js   # Атомик шилжүүлгийн гол логик
├── utils/
│   ├── audit.js             # audit_logs бичих
│   └── validators.js        # input validation
└── public/
    ├── login.html           # Нэвтрэх/бүртгүүлэх
    ├── dashboard.html       # Хянах самбар
    ├── css/style.css
    └── js/{login,dashboard}.js
```

## Суулгах, ажиллуулах

```bash
# 1. Хавтас руу орох
cd /Users/bilgeehatesyou/Desktop/golomtbank

# 2. .env файл (DB тохиргоо)
cat > .env <<EOF
PORT=3000
NODE_ENV=development
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=transaction_db
DB_USER=root
DB_PASSWORD=yourpassword
DB_POOL_LIMIT=25
SESSION_SECRET=$(openssl rand -hex 32)
EOF

# 3. Schema үүсгэх
npm run init-db

# 4. Сервер эхлүүлэх
npm start
```

`http://localhost:3000` дээр нэвтрэх/бүртгүүлэх цонх гарна.
Бүртгүүлсэн хэрэглэгчид автоматаар **100,000 MNT** үлдэгдэлтэй `checking` данс нээгдэнэ.

## Голомт банкны системийн архитектур

```mermaid
flowchart LR
  Browser[Хэрэглэгч<br/>Browser] -- HTTPS --> LB[Load Balancer<br/>nginx / HAProxy]
  LB --> App1[Node.js App 1]
  LB --> App2[Node.js App 2]
  LB --> AppN[Node.js App N]
  App1 --> MySQL[(MySQL 8<br/>Primary)]
  App2 --> MySQL
  AppN --> MySQL
  MySQL -. replication .-> MySQLR[(MySQL<br/>Read Replica)]
  App1 -. async .-> Worker[Audit / Notification<br/>Worker]
  Worker --> MySQL
```

- **Stateless app:** бүх session-ыг MySQL-д хадгална → дурын воркер ажиллаж болно.
- **Read replica** (заавал биш, дараа нь): `/api/transactions` GET хүсэлтүүдийг унших реплик руу чиглүүлж, primary-г бичихэд чөлөөлнө.

## DB Schema (гол хүснэгтүүд)

```mermaid
erDiagram
  USERS ||--o{ ACCOUNTS : owns
  ACCOUNTS ||--o{ TRANSACTIONS : "sender/receiver"
  TRANSACTIONS ||--o{ ACCOUNT_LEDGER : "double-entry"
  USERS ||--o{ AUDIT_LOGS : "performed by"

  USERS {
    BIGINT id PK
    VARCHAR username UK
    VARCHAR password_hash
    VARCHAR phone UK
    VARCHAR email UK
    ENUM role
    ENUM status
    INT failed_logins
  }
  ACCOUNTS {
    BIGINT id PK
    VARCHAR account_number UK
    BIGINT user_id FK
    ENUM account_type
    CHAR currency
    DECIMAL balance
    ENUM status
    DECIMAL daily_limit
    DECIMAL per_tx_limit
  }
  TRANSACTIONS {
    BIGINT id PK
    CHAR reference UK
    BIGINT sender_account_id FK
    BIGINT receiver_account_id FK
    DECIMAL amount
    CHAR currency
    ENUM status
    VARCHAR idempotency_key
    TIMESTAMP created_at
  }
  ACCOUNT_LEDGER {
    BIGINT id PK
    BIGINT transaction_id FK
    BIGINT account_id FK
    ENUM entry_type
    DECIMAL amount
    DECIMAL balance_after
    TIMESTAMP posted_at
  }
  AUDIT_LOGS {
    BIGINT id PK
    BIGINT user_id FK
    VARCHAR action
    JSON meta
    VARCHAR ip
    TIMESTAMP created_at
  }
```

## Атомик шилжүүлгийн логик

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant DB as MySQL
  C->>A: POST /api/transactions<br/>(sender, receiver, amount, idem-key)
  A->>A: validate
  A->>DB: BEGIN
  A->>DB: SELECT ... FOR UPDATE<br/>sender account
  A->>DB: SELECT ... FOR UPDATE<br/>receiver account
  A->>DB: Check balance, limits, status
  A->>DB: INSERT transactions (status=completed)
  A->>DB: UPDATE sender.balance -= amount
  A->>DB: UPDATE receiver.balance += amount
  A->>DB: INSERT account_ledger (debit+credit)
  A->>DB: COMMIT
  A-->>C: 201 + transaction + ledger
```

Аль нэг алдаа гарвал `ROLLBACK` — мөнгө "алга" болохгүй.

**Яагаад `FOR UPDATE`?**
Зэрэг ижил данс руу 2 request оруулбал (жишээ нь хос click), энгийн `SELECT`-ээр
хоёулаа нэгэн зэрэг уншиж, хоёулаа "хүрэлцээтэй" гэж шийдээд хоёулаа хасаж болно.
`FOR UPDATE` нь эхний request-д row-level exclusive lock өгч, хоёр дахь нь
эхнийх COMMIT болоогүй бол хүлээнэ. Ингэснээр **race condition үүсэхгүй**.

**Idempotency key:**
Хэрэглэгч "Илгээх" товч дарсан чинь сүлжээ тасарч, дахин дарвал хоёр дахин
шилжүүлэхгүй. Client талд `idempotency_key` үүсгээд серверт илгээнэ.
Сервер `(user_id, idempotency_key)` давхардлыг шалгаж, байвал хуучин үр дүнг буцаана.

## Concurrency / Performance — 100,000 хүн

### Нэг сервер дээр (M=MySQL only, app нь horizontal scale)

| Тохиргоо                       | Утга                |
|--------------------------------|---------------------|
| App processes (PM2 cluster)    | 4–8 воркер          |
| MySQL `max_connections`        | 500–1000            |
| Node `DB_POOL_LIMIT` (per app) | 25                  |
| MySQL `innodb_buffer_pool_size`| RAM-ын 70%          |
| MySQL `innodb_log_file_size`   | 1G+                 |
| MySQL `tmp_table_size`         | 64M                 |

### Performance стратеги

1. **Row-level lock** (`SELECT … FOR UPDATE`) — мөнгө шилжүүлэлтэд
   зөвхөн тухайн хоёр данс lock-лагдана. Бусад дансны гүйлгээнд нөлөөлөхгүй.
2. **Indexes** — бүх хайлтын баганад индекс (user_id, created_at, account_number, status, currency).
3. **Prepared statements cache** — `mysql2` нь query-г автоматаар кэшлэнэ.
4. **Connection pool** — 25 хүртэлх нэгэн зэрэг холболт. Queue-д хүлээнэ.
5. **Pagination cap** — `LIMIT` ≤ 100. Хэрэглэгч сая сая бичлэг нэг дороос татаж чадахгүй.
6. **Decimal** — мөнгө бүгд `DECIMAL(20,4)` — floating point round алдаагүй.
7. **Account version** (`version` багана) — optimistic lock нэмэлт давхарга (одоогоор unused).
8. **Audit log async** — fail-silent; үндсэн transaction-ыг удаашруулахгүй.

### Хэмжүүр (эхний туршилтын тооцоо)

- **Данс нээх**: 1 SELECT + 1 INSERT = ~5ms
- **Шилжүүлэг** (амжилттай): 2 SELECT FOR UPDATE + 1 INSERT + 2 UPDATE + 2 INSERT(ledger) = ~15-25ms
- **Жагсаалт + хайлт** (paged, indexed): ~10-30ms
- **Бүртгүүлэх**: 1 SELECT + 1 INSERT users + 1 INSERT accounts = ~10ms

100k хүн хоногт ~3 гүйлгээ хийнэ гэж үзвэл ~300k TPS spike бүхий ~20-30 TPS sustained.
Нэг сервер дээр хялбархан ажиллана. **10x өсөлт** = read replica + Redis cache.

### Хэмжүүрийн дараагийн алхам

```mermaid
flowchart LR
  C[Clients] --> CDN[CDN]
  CDN --> LB[Nginx LB]
  LB --> A1[App 1]
  LB --> A2[App 2]
  A1 --> Redis[(Redis<br/>session, hot balance cache)]
  A2 --> Redis
  A1 --> MQ[RabbitMQ/Kafka<br/>audit, notifications]
  A2 --> MQ
  A1 --> Primary[(MySQL Primary<br/>write)]
  A2 --> Primary
  Primary --> Replica[(MySQL Read Replica)]
  A1 -. reads .-> Replica
  A2 -. reads .-> Replica
```

- **Redis**: дансны үлдэгдлийн 5 секундын cache — listing dashboard-д.
- **Read replica**: `GET /api/transactions`, `GET /api/accounts/:id/statement`.
- **Queue**: audit log, notification, statement PDF — async worker-д.
- **Sharding**: 1M+ данс бол `account_number` хэшээр DB-ууд салгана.

## Аюулгүй байдал

| Аюул                     | Хамгаалалт                              |
|--------------------------|-----------------------------------------|
| Brute force login        | Rate limit 5/5мин + account lock 10/10  |
| Session fixation         | `req.session.regenerate()` login дээр   |
| XSS                      | HTML escape (frontend) + helmet (заавал) |
| CSRF                     | SameSite=lax cookie (заавал csurf token нэмэх) |
| SQL injection            | Prepared statements (`?` placeholders)  |
| Mass assignment          | Validation бүр field-ээр               |
| Idempotency replay       | `(user_id, idempotency_key)` unique     |
| Race condition           | `FOR UPDATE` row lock                   |
| Negative balance         | `CHECK balance >= 0` + explicit guard   |
| Self-transfer            | `CHECK sender <> receiver` + validator  |
| Account tampering        | status check + owner check              |

## Аудит

`audit_logs` хүснэгтэд бүртгэгдэнэ:
- `user.registered`, `user.login`, `user.logout`
- `account.opened`
- `transfer.completed`
- (ирээдүйд) `account.frozen`, `admin.*`

Бүх log нь JSON `meta` талбартай — forensic-д ашиглана.

## API reference

### Auth
```
POST /api/auth/register    { username, password, phone?, email? }
POST /api/auth/login       { username, password }
POST /api/auth/logout
GET  /api/auth/me
```

### Accounts
```
POST /api/accounts                       { account_type, currency, initial_balance }
GET  /api/accounts
GET  /api/accounts/:account_number
GET  /api/accounts/:account_number/statement?limit=50&offset=0
```

### Transactions
```
POST /api/transactions                   { sender_account, receiver_account, amount, currency, description, idempotency_key? }
GET  /api/transactions?q=&currency=&account=&direction=in|out&from=&to=&page=1&limit=20
GET  /api/transactions/summary           (валютын тархалт, сүүлийн 7 хоног)
GET  /api/transactions/:id
```

## Цаашдын хөгжүүлэлт

- [ ] 2FA / OTP (SMS, email)
- [ ] Cross-currency гүйлгээ + FX rate provider
- [ ] Recurring / scheduled transfers
- [ ] Beneficiary list (хадгалсан хүлээн авагч)
- [ ] Notification worker (email/SMS)
- [ ] PDF statement generator
- [ ] Admin dashboard (хэрэглэгч удирдлага, freeze)
- [ ] OpenAPI / Swagger documentation
- [ ] Helmet + CSRF token middleware
- [ ] Docker + docker-compose + CI
