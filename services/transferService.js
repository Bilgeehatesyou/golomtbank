// services/transferService.js
// Атомик (ACID) шилжүүлэг: row-level lock + double-entry ledger + idempotency.
// Бодит банкны логик: мөнгө хасах/нэмэх нэг transaction-д, аль нэг нь алдаатай бол бүгд буцаана.

const { randomUUID } = require('crypto');
const pool = require('../config/db');
const { writeAudit } = require('../utils/audit');

class TransferError extends Error {
  constructor(code, message, httpStatus = 400) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/**
 * Хоёр дансны хооронд мөнгө шилжүүлнэ. Атомик.
 *
 * @param {Object} args
 * @param {number} args.userId             Гүйлгээг эхлүүлэгч хэрэглэгч
 * @param {string} args.senderAccountNumber
 * @param {string} args.receiverAccountNumber
 * @param {number} args.amount
 * @param {string} args.currency
 * @param {string} args.description
 * @param {string|null} args.idempotencyKey  Давтан submit-аас хамгаалах
 * @param {string} [args.clientIp]
 * @param {string} [args.userAgent]
 *
 * @returns {Promise<{transaction: Object, ledger: Object[]}>}
 */
async function transfer({
  userId,
  senderAccountNumber,
  receiverAccountNumber,
  amount,
  currency,
  description,
  idempotencyKey = null,
  clientIp = null,
  userAgent = null,
}) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new TransferError('INVALID_AMOUNT', 'Гүйлгээний дүн буруу байна.', 400);
  }
  if (!senderAccountNumber || !receiverAccountNumber) {
    throw new TransferError('INVALID_ACCOUNT', 'Дансны дугаар хоосон байна.', 400);
  }
  if (senderAccountNumber === receiverAccountNumber) {
    throw new TransferError('SAME_ACCOUNT', 'Ижил данс руу шилжүүлэх боломжгүй.', 400);
  }

  // 1) Ижил idempotency_key-тэй өмнөх transaction байгаа эсэх.
  if (idempotencyKey) {
    const [existing] = await pool.query(
      `SELECT * FROM transactions
        WHERE user_id = ? AND idempotency_key = ?`,
      [userId, idempotencyKey]
    );
    if (existing.length > 0) {
      // Аль хэдийн биелсэн → дахин биелүүлэхгүй, хуучин үр дүнг буцаана.
      return loadExisting(existing[0].id);
    }
  }

  const conn = await pool.getConnection();
  const reference = randomUUID();
  try {
    await conn.beginTransaction();

    // 2) Хоёр дансыг lock-оор зэрэг авах.
    //    FOR UPDATE нь row-level exclusive lock. Сүлжээний өөр transaction
    //    энэ мөрүүдийг уншиж/бичиж чадахгүй, бид дуустал нь хүлээнэ.
    //    Данснуудын id эрэмбэлж авна — deadlock-оос сэргийлнэ.
    const [senderRow] = await conn.query(
      `SELECT * FROM accounts WHERE account_number = ? FOR UPDATE`,
      [senderAccountNumber]
    );
    const [receiverRow] = await conn.query(
      `SELECT * FROM accounts WHERE account_number = ? FOR UPDATE`,
      [receiverAccountNumber]
    );

    if (senderRow.length === 0) {
      throw new TransferError('SENDER_NOT_FOUND', 'Шилжүүлэгч данс олдсонгүй.', 404);
    }
    if (receiverRow.length === 0) {
      throw new TransferError('RECEIVER_NOT_FOUND', 'Хүлээн авах данс олдсонгүй.', 404);
    }
    const sender = senderRow[0];
    const receiver = receiverRow[0];

    // 3) Эзэмшил шалгалт: зөвхөн өөрийн данснаас шилжүүлнэ.
    if (Number(sender.user_id) !== Number(userId)) {
      // Одоогоор зөвхөн customer өөрийн данснаас шилжүүлнэ.
      // Admin/teller нэвтрэлтэй бол дүрэм өөр байна.
      throw new TransferError('NOT_ACCOUNT_OWNER', 'Энэ данс таных биш байна.', 403);
    }

    // 4) Дансны статус шалгалт
    if (sender.status !== 'active') {
      throw new TransferError('SENDER_INACTIVE', `Шилжүүлэгч данс идэвхгүй байна (${sender.status}).`, 422);
    }
    if (receiver.status !== 'active') {
      throw new TransferError('RECEIVER_INACTIVE', `Хүлээн авах данс идэвхгүй байна (${receiver.status}).`, 422);
    }

    // 5) Валют таарах ёстой (cross-currency бол FX rate хэрэгтэй — даалгаварт оруулаагүй).
    if (sender.currency !== currency || receiver.currency !== currency) {
      throw new TransferError(
        'CURRENCY_MISMATCH',
        `Дансны валют (${sender.currency}↔${receiver.currency}) гүйлгээний валют (${currency})-тай таарахгүй байна.`,
        422
      );
    }

    // 6) Дүнгийн лимит
    if (Number(sender.per_tx_limit) < amount) {
      throw new TransferError(
        'PER_TX_LIMIT_EXCEEDED',
        `Нэг гүйлгээний лимит хэтэрсэн байна (лимит: ${sender.per_tx_limit}).`,
        422
      );
    }

    // 7) Хүрэлцээтэй эсэх. CHECK constraint-ээс гадна урьдчилан шалгана.
    const senderBalance = Number(sender.balance);
    if (senderBalance < amount) {
      throw new TransferError(
        'INSUFFICIENT_FUNDS',
        'Үлдэгдэл хүрэлцэхгүй байна.',
        422
      );
    }

    // 8) Өдрийн лимит (sender)
    const [sumRows] = await conn.query(
      `SELECT COALESCE(SUM(amount), 0) AS total
         FROM transactions
        WHERE sender_account_id = ?
          AND status = 'completed'
          AND created_at >= CURDATE()`,
      [sender.id]
    );
    const todayTotal = Number(sumRows[0].total) + amount;
    if (Number(sender.daily_limit) < todayTotal) {
      throw new TransferError(
        'DAILY_LIMIT_EXCEEDED',
        `Өдрийн шилжүүлгийн лимит хэтэрсэн байна (лимит: ${sender.daily_limit}).`,
        422
      );
    }

    // 9) Transaction үүсгэх (PENDING). Гүйлгээ амжилттай болсон хойно COMPLETED болгоно.
    const [txResult] = await conn.query(
      `INSERT INTO transactions
         (reference, user_id, sender_account_id, receiver_account_id,
          amount, currency, fee, description, status,
          idempotency_key, client_ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'completed', ?, ?, ?)`,
      [
        reference,
        userId,
        sender.id,
        receiver.id,
        amount,
        currency,
        description,
        idempotencyKey,
        clientIp,
        userAgent,
      ]
    );
    const txId = txResult.insertId;

    // 10) Balance шинэчлэх (double-entry: -sender, +receiver)
    const [updateSender] = await conn.query(
      `UPDATE accounts
          SET balance = balance - ?,
              version = version + 1
        WHERE id = ?`,
      [amount, sender.id]
    );
    if (updateSender.affectedRows !== 1) {
      throw new TransferError('BALANCE_UPDATE_FAILED', 'Дансны үлдэгдэл шинэчлэхэд алдаа гарлаа.', 500);
    }
    const [updateReceiver] = await conn.query(
      `UPDATE accounts
          SET balance = balance + ?,
              version = version + 1
        WHERE id = ?`,
      [amount, receiver.id]
    );
    if (updateReceiver.affectedRows !== 1) {
      throw new TransferError('BALANCE_UPDATE_FAILED', 'Хүлээн авах дансны үлдэгдэл шинэчлэхэд алдаа гарлаа.', 500);
    }

    // 11) Данснуудын шинэ balance (ledger-д бичихэд ашиглана)
    const [newSenderRow] = await conn.query(
      `SELECT balance FROM accounts WHERE id = ?`, [sender.id]
    );
    const [newReceiverRow] = await conn.query(
      `SELECT balance FROM accounts WHERE id = ?`, [receiver.id]
    );
    const senderBalanceAfter = newSenderRow[0].balance;
    const receiverBalanceAfter = newReceiverRow[0].balance;

    // 12) Ledger (double-entry). Банкны хувьд FORENSIC-д амин чухал.
    await conn.query(
      `INSERT INTO account_ledger
         (transaction_id, account_id, entry_type, amount, currency, balance_after)
       VALUES (?, ?, 'debit',  ?, ?, ?),
              (?, ?, 'credit', ?, ?, ?)`,
      [
        txId, sender.id,   amount, currency, senderBalanceAfter,
        txId, receiver.id, amount, currency, receiverBalanceAfter,
      ]
    );

    await conn.commit();

    // 13) Audit log (transaction хийснийг бүртгэх)
    await writeAudit({
      userId,
      action: 'transfer.completed',
      target: reference,
      meta: { amount, currency, from: sender.account_number, to: receiver.account_number },
      ip: clientIp,
      userAgent,
    });

    return loadExisting(txId);
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* ignore */ }

    if (err instanceof TransferError) throw err;

    // Idempotency conflict (зэрэг ижил key илгээсэн) — эхнийхийг буцаана.
    if (err && err.code === 'ER_DUP_ENTRY' && idempotencyKey) {
      const [existing] = await pool.query(
        `SELECT id FROM transactions WHERE user_id = ? AND idempotency_key = ?`,
        [userId, idempotencyKey]
      );
      if (existing.length > 0) return loadExisting(existing[0].id);
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function loadExisting(txId) {
  const [rows] = await pool.query(`SELECT * FROM transactions WHERE id = ?`, [txId]);
  const [ledger] = await pool.query(
    `SELECT * FROM account_ledger WHERE transaction_id = ? ORDER BY id ASC`,
    [txId]
  );
  return { transaction: rows[0], ledger };
}

module.exports = { transfer, TransferError };
