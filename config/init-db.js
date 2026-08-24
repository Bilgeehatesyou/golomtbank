// Схем үүсгэх туслах скрипт: node config/init-db.js (эсвэл npm run init-db)
const fs = require('fs');
const path = require('path');
const pool = require('./db');

async function initDb() {
  const schema = fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8');

  // SET NAMES мөр болон коммент мөрүүдийг хасаад, ';'-ээр тусад нь statement болгоно
  const statements = schema
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  try {
    for (const stmt of statements) {
      try {
        await pool.query(stmt);
      } catch (err) {
        // Индекс аль хэдийн байвал алгасна (дахин ажиллуулахад зориулав)
        if (err.code === 'ER_DUP_KEYNAME') {
          console.log(`Индекс аль хэдийн байна, алгасаж байна: ${err.sqlMessage}`);
          continue;
        }
        throw err;
      }
    }
    console.log('Өгөгдлийн сангийн бүтэц амжилттай үүслээ.');
  } catch (err) {
    console.error('Схем үүсгэхэд алдаа гарлаа:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

initDb();
