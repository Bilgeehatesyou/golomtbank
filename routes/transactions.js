// routes/transactions.js — Шилжүүлэг хийх, жагсаалт, дэлгэрэнгүй.
const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { transfer, TransferError } = require('../services/transferService');
const {
  validateAccountNumber,
  validateAmount,
  validateCurrency,
  validateDescription,
} = require('../utils/validators');

const router = express.Router();

// POST /api/transactions — Шилжүүлэг (атомик)
router.post('/', requireAuth, async (req, res) => {
  const {
    sender_account, receiver_account,
    amount, currency, description,
    idempotency_key: idempotencyKey = null,
  } = req.body || {};

  const errors = {};
  const sErr = validateAccountNumber(sender_account); if (sErr) errors.sender_account = sErr;
  const rErr = validateAccountNumber(receiver_account); if (rErr) errors.receiver_account = rErr;
  const aErr = validateAmount(amount); if (aErr) errors.amount = aErr;
  const cErr = validateCurrency(currency); if (cErr) errors.currency = cErr;
  const dErr = validateDescription(description); if (dErr) errors.description = dErr;
  if (Object.keys(errors).length > 0) return res.status(400).json({ errors });

  try {
    const result = await transfer({
      userId: req.session.userId,
      senderAccountNumber: sender_account.trim(),
      receiverAccountNumber: receiver_account.trim(),
      amount: Number(amount),
      currency: currency.trim().toUpperCase(),
      description: description.trim(),
      idempotencyKey,
      clientIp: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return res.status(201).json({
      message: 'Гүйлгээ амжилттай.',
      transaction: result.transaction,
      ledger: result.ledger,
    });
  } catch (err) {
    if (err instanceof TransferError) {
      return res.status(err.httpStatus).json({ error: err.message, code: err.code });
    }
    console.error('Шилжүүлгийн алдаа:', err);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

// GET /api/transactions — Гүйлгээний жагсаалт + хайлт + pagination
router.get('/', requireAuth, async (req, res) => {
  try {
    const {
      q, currency, status, direction,
      from, to, minAmount, maxAmount,
      page = 1, limit = 20, account = null,
    } = req.query;

    const conditions = ['t.user_id = ?'];
    const params = [req.session.userId];

    if (q && String(q).trim()) {
      conditions.push(`(sa.account_number LIKE ? OR ra.account_number LIKE ? OR t.description LIKE ? OR t.reference LIKE ?)`);
      const likeQ = `%${String(q).trim()}%`;
      params.push(likeQ, likeQ, likeQ, likeQ);
    }
    if (currency && String(currency).trim()) {
      conditions.push('t.currency = ?');
      params.push(String(currency).trim().toUpperCase());
    }
    if (status && String(status).trim()) {
      conditions.push('t.status = ?');
      params.push(String(status).trim());
    }
    if (account && validateAccountNumber(account) === null) {
      // Тухайн данстай холбоотой бүх гүйлгээг харах
      conditions.push('(sa.account_number = ? OR ra.account_number = ?)');
      params.push(account, account);
    }
    if (direction === 'in') {
      conditions.push('ra.user_id = ?');
    } else if (direction === 'out') {
      conditions.push('sa.user_id = ?');
    }
    if (from) { conditions.push('t.created_at >= ?'); params.push(from); }
    if (to)   { conditions.push('t.created_at <= ?'); params.push(to); }
    if (minAmount) {
      const n = Number(minAmount); if (Number.isFinite(n)) {
        conditions.push('t.amount >= ?'); params.push(n);
      }
    }
    if (maxAmount) {
      const n = Number(maxAmount); if (Number.isFinite(n)) {
        conditions.push('t.amount <= ?'); params.push(n);
      }
    }

    const whereClause = conditions.join(' AND ');
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS count
         FROM transactions t
         JOIN accounts sa ON sa.id = t.sender_account_id
         JOIN accounts ra ON ra.id = t.receiver_account_id
        WHERE ${whereClause}`,
      params
    );
    const total = Number(countRows[0].count);

    const [dataRows] = await pool.query(
      `SELECT t.*,
              sa.account_number AS sender_account_number,
              ra.account_number AS receiver_account_number,
              su.username       AS sender_username,
              ru.username       AS receiver_username
         FROM transactions t
         JOIN accounts sa ON sa.id = t.sender_account_id
         JOIN accounts ra ON ra.id = t.receiver_account_id
         JOIN users    su ON su.id = sa.user_id
         JOIN users    ru ON ru.id = ra.user_id
        WHERE ${whereClause}
        ORDER BY t.created_at DESC
        LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    return res.json({
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
      transactions: dataRows,
    });
  } catch (err) {
    console.error('Гүйлгээ хайх алдаа:', err);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

// GET /api/transactions/summary — орлого/зарлага, валютын тархалт (dashboard chart)
router.get('/summary', requireAuth, async (req, res) => {
  try {
    const userId = req.session.userId;
    const [byCurrency] = await pool.query(
      `SELECT t.currency,
              SUM(CASE WHEN sa.user_id = ? THEN t.amount ELSE 0 END) AS outgoing,
              SUM(CASE WHEN ra.user_id = ? THEN t.amount ELSE 0 END) AS incoming,
              COUNT(*) AS total_count
         FROM transactions t
         JOIN accounts sa ON sa.id = t.sender_account_id
         JOIN accounts ra ON ra.id = t.receiver_account_id
        WHERE (sa.user_id = ? OR ra.user_id = ?)
          AND t.status = 'completed'
        GROUP BY t.currency`,
      [userId, userId, userId, userId]
    );
    const [last7days] = await pool.query(
      `SELECT DATE(t.created_at) AS day,
              SUM(CASE WHEN sa.user_id = ? THEN t.amount ELSE 0 END) AS outgoing,
              SUM(CASE WHEN ra.user_id = ? THEN t.amount ELSE 0 END) AS incoming
         FROM transactions t
         JOIN accounts sa ON sa.id = t.sender_account_id
         JOIN accounts ra ON ra.id = t.receiver_account_id
        WHERE (sa.user_id = ? OR ra.user_id = ?)
          AND t.status = 'completed'
          AND t.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        GROUP BY DATE(t.created_at)
        ORDER BY day ASC`,
      [userId, userId, userId, userId]
    );
    return res.json({ by_currency: byCurrency, last_7_days: last7days });
  } catch (err) {
    console.error('Summary алдаа:', err);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

// GET /api/transactions/:id — нэг гүйлгээний дэлгэрэнгүй
router.get('/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID буруу байна.' });
  }
  try {
    const [rows] = await pool.query(
      `SELECT t.*,
              sa.account_number AS sender_account_number,
              ra.account_number AS receiver_account_number
         FROM transactions t
         JOIN accounts sa ON sa.id = t.sender_account_id
         JOIN accounts ra ON ra.id = t.receiver_account_id
        WHERE t.id = ? AND (t.user_id = ? OR sa.user_id = ? OR ra.user_id = ?)`,
      [id, req.session.userId, req.session.userId, req.session.userId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Гүйлгээ олдсонгүй.' });
    const [ledger] = await pool.query(
      `SELECT * FROM account_ledger WHERE transaction_id = ? ORDER BY id ASC`,
      [id]
    );
    return res.json({ transaction: rows[0], ledger });
  } catch (err) {
    console.error('Гүйлгээ харах алдаа:', err);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

module.exports = router;
