// routes/accounts.js — Дансны CRUD
// Хэрэглэгч өөрийн дансыг нээж, жагсааж, харна.

const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { writeAudit } = require('../utils/audit');
const { validateAccountNumber, validateCurrency } = require('../utils/validators');

const router = express.Router();
const ACCOUNT_TYPES = new Set(['checking', 'savings', 'card']);

// POST /api/accounts — шинэ данс нээх
router.post('/', requireAuth, async (req, res) => {
  const { account_type = 'checking', currency = 'MNT', initial_balance = 0 } = req.body || {};
  if (!ACCOUNT_TYPES.has(account_type)) {
    return res.status(400).json({ error: 'Буруу дансны төрөл.' });
  }
  const cErr = validateCurrency(currency);
  if (cErr) return res.status(400).json({ error: cErr });
  const init = Number(initial_balance);
  if (!Number.isFinite(init) || init < 0) {
    return res.status(400).json({ error: 'Эхний үлдэгдэл 0-ээс их буюу тэнцүү байх ёстой.' });
  }
  if (init > 100000000) {
    return res.status(400).json({ error: 'Эхний үлдэгдэл хэт их байна.' });
  }

  // Дансны дугаар — 12 оронтой санамсаргүй тоо. Бодит системд IBAN/BBAN + check digit.
  const accountNumber = String(Math.floor(10_000_000_000 + Math.random() * 89_999_999_999));

  try {
    const [result] = await pool.query(
      `INSERT INTO accounts
         (account_number, user_id, account_type, currency, balance, status,
          daily_limit, per_tx_limit)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      [
        accountNumber,
        req.session.userId,
        account_type,
        currency.toUpperCase(),
        init,
        init >= 100000 ? 5000000 : 1000000, // том дансанд том лимит
        init >= 100000 ? 500000 : 100000,
      ]
    );

    await writeAudit({
      userId: req.session.userId,
      action: 'account.opened',
      target: accountNumber,
      meta: { account_type, currency, initial_balance: init },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    const [rows] = await pool.query(`SELECT * FROM accounts WHERE id = ?`, [result.insertId]);
    return res.status(201).json({ account: rows[0] });
  } catch (err) {
    console.error('Данс нээхэд алдаа:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Дансны дугаар давхацсан байна, дахин оролдоно уу.' });
    }
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

// GET /api/accounts — миний дансууд
router.get('/', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM accounts
        WHERE user_id = ? AND status <> 'closed'
        ORDER BY opened_at DESC`,
      [req.session.userId]
    );
    return res.json({ accounts: rows });
  } catch (err) {
    console.error('Данс жагсаах алдаа:', err);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

// GET /api/accounts/:number — нэг дансны мэдээлэл
router.get('/:number', requireAuth, async (req, res) => {
  const err = validateAccountNumber(req.params.number);
  if (err) return res.status(400).json({ error: err });
  try {
    const [rows] = await pool.query(
      `SELECT * FROM accounts WHERE account_number = ? AND user_id = ?`,
      [req.params.number, req.session.userId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Данс олдсонгүй.' });
    return res.json({ account: rows[0] });
  } catch (e) {
    console.error('Данс харах алдаа:', e);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

// GET /api/accounts/:number/statement — Дансны хуулга (ledger-ээс)
router.get('/:number/statement', requireAuth, async (req, res) => {
  const err = validateAccountNumber(req.params.number);
  if (err) return res.status(400).json({ error: err });
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

  try {
    const [accRows] = await pool.query(
      `SELECT id, account_number, currency, balance FROM accounts
        WHERE account_number = ? AND user_id = ?`,
      [req.params.number, req.session.userId]
    );
    if (accRows.length === 0) return res.status(404).json({ error: 'Данс олдсонгүй.' });
    const account = accRows[0];

    const [ledger] = await pool.query(
      `SELECT l.*, t.description, t.reference
         FROM account_ledger l
         JOIN transactions t ON t.id = l.transaction_id
        WHERE l.account_id = ?
        ORDER BY l.posted_at DESC, l.id DESC
        LIMIT ? OFFSET ?`,
      [account.id, limit, offset]
    );
    return res.json({ account, entries: ledger });
  } catch (e) {
    console.error('Statement харах алдаа:', e);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

module.exports = router;
