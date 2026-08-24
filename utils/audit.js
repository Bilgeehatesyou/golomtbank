// utils/audit.js — Аудит лог бичих (async, fail-silent).
// Аудит бичихэд алдаа гарсан ч үндсэн transaction-ыг болиулахгүй.

const pool = require('../config/db');

async function writeAudit({ userId = null, action, target = null, meta = null, ip = null, userAgent = null }) {
  try {
    await pool.query(
      `INSERT INTO audit_logs (user_id, action, target, meta, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        userId,
        action,
        target,
        meta == null ? null : JSON.stringify(meta),
        ip,
        userAgent,
      ]
    );
  } catch (err) {
    // Fail-silent: audit доголдвол ч үйлчилгээ зогсоохгүй.
    console.error('audit бичихэд алдаа:', err.message);
  }
}

module.exports = { writeAudit };
