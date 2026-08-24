// config/db.js — MySQL холболтын pool.
// 100k хүн дээр ажиллахын тулд pool size, timeout зөв тохируулна.

const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  database: process.env.DB_NAME || 'transaction_db',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  waitForConnections: true,
  // Нэг сервер дээр хамгийн их ~50 хүсэлт зэрэг (8-core × 8) зөвшөөрнө.
  // Хэт өндөр байвал MySQL thread-ууд шавхагдаж, latency ихэснэ.
  connectionLimit: Number(process.env.DB_POOL_LIMIT) || 25,
  queueLimit: 0,
  // Холболт идэвхгүй байвал 10 минутын дараа таслана (MySQL wait_timeout-ээс бага).
  idleTimeout: 60_000,
  // DECIMAL/DECIMAL-ыг string-ээр авна — нарийвчлал хадгалах.
  // API-д шаардлагатай газар Number() руу хөрвүүлнэ.
  decimalNumbers: false,
  // Prepared statements cache
  enableKeepAlive: true,
  keepAliveInitialDelay: 10_000,
  // MySQL 8 default charset
  charset: 'utf8mb4_unicode_ci',
  dateStrings: false,
});

module.exports = pool;
