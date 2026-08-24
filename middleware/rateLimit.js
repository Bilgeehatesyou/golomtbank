// middleware/rateLimit.js — Login brute-force хамгаалалт.
// 5 минутын цонхонд 5 удаа бүтэлгүйтвэл 15 минут түгжинэ.

const pool = require('../config/db');

const MAX_FAILS = 5;
const WINDOW_MINUTES = 5;
const LOCK_MINUTES = 15;

async function isLockedOut(username, ip) {
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000);
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS fails
       FROM login_attempts
      WHERE success = 0
        AND created_at >= ?
        AND (username = ? OR ip = ?)`,
    [since, username, ip]
  );
  return Number(rows[0].fails) >= MAX_FAILS;
}

async function recordAttempt({ username, ip, success }) {
  try {
    await pool.query(
      `INSERT INTO login_attempts (username, ip, success) VALUES (?, ?, ?)`,
      [username, ip, success ? 1 : 0]
    );
  } catch (err) {
    console.error('login_attempts бичихэд алдаа:', err.message);
  }
}

function clientIpOf(req) {
  // proxy-аас ирсэн бол X-Forwarded-For-ыг хэрэглэнэ.
  const xf = req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.length > 0) return xf.split(',')[0].trim();
  return req.ip || req.connection?.remoteAddress || 'unknown';
}

function lockMessage() {
  return `Хэт олон бүтэлгүй оролдлого. ${LOCK_MINUTES} минут хүлээнэ үү.`;
}

module.exports = { isLockedOut, recordAttempt, clientIpOf, lockMessage, LOCK_MINUTES };
