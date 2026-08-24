// routes/auth.js — Бүртгүүлэх, нэвтрэх (rate-limit + audit + 2FA заавал optional).
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { writeAudit } = require('../utils/audit');
const { validateUsername, validatePassword } = require('../utils/validators');
const { isLockedOut, recordAttempt, clientIpOf } = require('../middleware/rateLimit');

const router = express.Router();

router.post('/register', async (req, res) => {
  try {
    const { username, password, phone = null, email = null } = req.body || {};
    const uErr = validateUsername(username);
    if (uErr) return res.status(400).json({ error: uErr });
    const pErr = validatePassword(password);
    if (pErr) return res.status(400).json({ error: pErr });

    const [existing] = await pool.query(
      `SELECT id FROM users WHERE username = ? OR (phone IS NOT NULL AND phone = ?) OR (email IS NOT NULL AND email = ?)`,
      [username.trim(), phone, email]
    );
    if (existing.length > 0) {
      return res.status(409).json({ error: 'Хэрэглэгчийн нэр, утас, эсвэл имэйл бүртгэлтэй байна.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const [result] = await pool.query(
      `INSERT INTO users (username, password_hash, phone, email)
       VALUES (?, ?, ?, ?)`,
      [username.trim(), passwordHash, phone, email]
    );

    // Бүртгүүлсэн хэрэглэгчид автоматаар MNT харилцах данс нээж өгнө.
    const accountNumber = String(Math.floor(10_000_000_000 + Math.random() * 89_999_999_999));
    await pool.query(
      `INSERT INTO accounts
         (account_number, user_id, account_type, currency, balance, status,
          daily_limit, per_tx_limit)
       VALUES (?, ?, 'checking', 'MNT', 100000, 'active', 1000000, 100000)`,
      [accountNumber, result.insertId]
    );

    const [rows] = await pool.query(
      `SELECT id, username, phone, email, role, status, created_at FROM users WHERE id = ?`,
      [result.insertId]
    );

    await writeAudit({
      userId: result.insertId,
      action: 'user.registered',
      target: rows[0].username,
      meta: { phone, email },
      ip: clientIpOf(req),
      userAgent: req.headers['user-agent'],
    });

    return res.status(201).json({
      message: 'Амжилттай бүртгэгдлээ. Анхны данс танд нээгдлээ.',
      user: rows[0],
      initial_account: { account_number: accountNumber, balance: 100000, currency: 'MNT' },
    });
  } catch (err) {
    console.error('Register алдаа:', err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Мэдээлэл давхардаж байна.' });
    }
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

router.post('/login', async (req, res) => {
  const ip = clientIpOf(req);
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Хэрэглэгчийн нэр болон нууц үгийг оруулна уу.' });
  }

  try {
    if (await isLockedOut(username.trim(), ip)) {
      return res.status(429).json({
        error: 'Хэт олон бүтэлгүй оролдлого. 15 минут хүлээнэ үү.',
      });
    }

    const [rows] = await pool.query(
      `SELECT * FROM users WHERE username = ?`,
      [username.trim()]
    );
    const user = rows[0];
    if (!user) {
      await recordAttempt({ username: username.trim(), ip, success: false });
      return res.status(401).json({ error: 'Хэрэглэгчийн нэр эсвэл нууц үг буруу байна.' });
    }
    if (user.status === 'locked') {
      return res.status(403).json({ error: 'Энэ бүртгэл түгжигдсэн байна. Дэмжлэгтэй холбогдоно уу.' });
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      await recordAttempt({ username: username.trim(), ip, success: false });
      await pool.query(
        `UPDATE users SET failed_logins = failed_logins + 1,
                          status = CASE WHEN failed_logins + 1 >= 10 THEN 'locked' ELSE status END
          WHERE id = ?`,
        [user.id]
      );
      return res.status(401).json({ error: 'Хэрэглэгчийн нэр эсвэл нууц үг буруу байна.' });
    }

    // Амжилттай нэвтрэлт
    await recordAttempt({ username: username.trim(), ip, success: true });
    await pool.query(
      `UPDATE users SET failed_logins = 0, last_login_at = NOW() WHERE id = ?`,
      [user.id]
    );

    // Session regenerate — session fixation халдлагаас сэргийлнэ.
    req.session.regenerate((err) => {
      if (err) {
        console.error('Session regenerate:', err);
        return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
      }
      req.session.userId = user.id;
      req.session.username = user.username;
      req.session.role = user.role;
      req.session.save(async (saveErr) => {
        if (saveErr) {
          console.error('Session save:', saveErr);
          return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
        }
        await writeAudit({
          userId: user.id,
          action: 'user.login',
          target: user.username,
          meta: null,
          ip,
          userAgent: req.headers['user-agent'],
        });
        return res.json({
          message: 'Амжилттай нэвтэрлээ.',
          user: { id: user.id, username: user.username, role: user.role },
        });
      });
    });
  } catch (err) {
    console.error('Login алдаа:', err);
    return res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
  }
});

router.post('/logout', (req, res) => {
  const userId = req.session?.userId;
  req.session.destroy(async (err) => {
    if (err) return res.status(500).json({ error: 'Гарахад алдаа гарлаа.' });
    res.clearCookie('connect.sid');
    if (userId) {
      await writeAudit({
        userId,
        action: 'user.logout',
        target: null,
        meta: null,
        ip: clientIpOf(req),
        userAgent: req.headers['user-agent'],
      });
    }
    return res.json({ message: 'Амжилттай гарлаа.' });
  });
});

router.get('/me', (req, res) => {
  if (req.session && req.session.userId) {
    return res.json({
      loggedIn: true,
      user: {
        id: req.session.userId,
        username: req.session.username,
        role: req.session.role,
      },
    });
  }
  return res.json({ loggedIn: false });
});

module.exports = router;
