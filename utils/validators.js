// utils/validators.js — Оролтын шалгалт.
// Бодит системд бол joi/zod гэх мэт сан ашигладаг; энд товч байлгалаа.

const ALLOWED_CURRENCIES = new Set(['MNT', 'USD', 'EUR', 'CNY', 'JPY', 'RUB', 'KRW', 'GBP']);
const { validateAccountInput, normalizeAccount } = require('./iban');

function validateUsername(username) {
  if (typeof username !== 'string') return 'Хэрэглэгчийн нэр буруу байна.';
  const u = username.trim();
  if (u.length < 3 || u.length > 50) return 'Хэрэглэгчийн нэр 3-50 тэмдэгт байх ёстой.';
  if (!/^[A-Za-z0-9_]+$/.test(u)) return 'Хэрэглэгчийн нэр латин үсэг, тоо, доогуур зураас байх ёстой.';
  return null;
}

function validatePassword(password) {
  if (typeof password !== 'string') return 'Нууц үг буруу байна.';
  if (password.length < 8) return 'Нууц үг багадаа 8 тэмдэгт байх ёстой.';
  if (password.length > 128) return 'Нууц үг хэт урт байна.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Нууц үг үсэг + тоо агуулсан байх ёстой.';
  return null;
}

function validateAccountNumber(account) {
  return validateAccountInput(account);
}

function validateAmount(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 'Дүн тоо байх ёстой.';
  if (n <= 0) return 'Дүн 0-ээс их байх ёстой.';
  if (!/^\d+(\.\d{1,4})?$/.test(String(amount).trim())) return 'Дүн 4 орны нарийвчлалтай байх ёстой.';
  if (n > 1e12) return 'Дүн хэтэрхий их байна.';
  return null;
}

function validateCurrency(currency) {
  if (typeof currency !== 'string') return 'Валют буруу байна.';
  const c = currency.trim().toUpperCase();
  if (!ALLOWED_CURRENCIES.has(c)) return `Валют дараах утгуудын нэг байх ёстой: ${[...ALLOWED_CURRENCIES].join(', ')}.`;
  return null;
}

function validateDescription(description) {
  if (typeof description !== 'string') return 'Гүйлгээний утга буруу байна.';
  const d = description.trim();
  if (d.length < 1) return 'Гүйлгээний утгыг заавал оруулна уу.';
  if (d.length > 255) return 'Гүйлгээний утга 255 тэмдэгтээс хэтрэхгүй байна.';
  return null;
}

module.exports = {
  ALLOWED_CURRENCIES,
  validateUsername,
  validatePassword,
  validateAccountNumber,
  validateAmount,
  validateCurrency,
  validateDescription,
};
