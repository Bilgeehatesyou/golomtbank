require('dotenv').config();
const express = require('express');
const path = require('path');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const pool = require('./config/db');

const authRoutes = require('./routes/auth');
const transactionRoutes = require('./routes/transactions');
const accountRoutes = require('./routes/accounts');

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

const sessionStore = new MySQLStore(
  {
    createDatabaseTable: true,
    schema: {
      tableName: 'sessions',
      columnNames: { session_id: 'session_id', expires: 'expires', data: 'data' },
    },
    // Хуучин session-ыг автоматаар цэвэрлэнэ
    clearExpired: true,
    checkExpirationInterval: 15 * 60 * 1000,
    expiration: 8 * 60 * 60 * 1000,
  },
  pool
);

app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

app.use(
  session({
    store: sessionStore,
    name: 'golomt.sid',
    secret: process.env.SESSION_SECRET || 'change-this-secret-key-in-production',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      maxAge: 1000 * 60 * 60 * 8, // 8 цаг
      httpOnly: true,
      secure: isProd,          // HTTPS дээр зөвхөн secure cookie
      sameSite: 'lax',
    },
  })
);

// API
app.use('/api/auth', authRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/transactions', transactionRoutes);

// Static frontend
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// 404 API handler
app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint олдсонгүй.' }));

// Global error handler
app.use((err, req, res, next) => {
  console.error('Глобал алдаа:', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Серверийн алдаа гарлаа.' });
});

app.listen(PORT, () => {
  console.log(`Голомт банк сервер http://localhost:${PORT} дээр ажиллаж байна`);
});
