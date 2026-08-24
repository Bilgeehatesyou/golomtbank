// utils/iban.js — Монгол улсын IBAN стандарт (ISO 13616, ISO 7064 MOD 97-10).
// Формат: MN + 2 check digit + 4 bank code + 16 account = 22 тэмдэгт.
// Банкны код 0040 = Голомт Банк (bicode GLMTMNUB-д нийцүүлсэн жишээ).

const COUNTRY_CODE = 'MN';
const BANK_CODE = '0040';
const ACCOUNT_LENGTH = 16;
const TOTAL_LENGTH = 22;

// Үсэг -> тоо хөрвүүлэлт (A=10, B=11, ..., Z=35)
const LETTER_TO_DIGIT = Object.fromEntries(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c, i) => [c, String(10 + i)])
);

function mod97(str) {
  // Том тоог string-ээр MOD 97 тооцоолох (BigInt шаардлагагүй).
  let rem = '';
  for (let i = 0; i < str.length; i++) {
    rem = String((Number(rem + str[i])) % 97);
  }
  return Number(rem);
}

function generateCheckDigits(bban) {
  // IBAN-ыг тооцоолоход: country + 00 + BBAN -> string -> letter->digit -> mod 97 -> 98 - rem
  const rearranged = bban + COUNTRY_CODE + '00';
  const expanded = rearranged.split('').map((c) => LETTER_TO_DIGIT[c] || c).join('');
  const rem = mod97(expanded);
  const check = 98 - rem;
  return String(check).padStart(2, '0');
}

/**
 * Голомт банкны шинэ IBAN үүсгэнэ.
 * @param {string} accountNumber 16 оронтой тоо (эсвэл санамсаргүй үүсгэнэ).
 * @returns {string} 22 тэмдэгт IBAN.
 */
function generateIban(accountNumber = null) {
  const acct = (accountNumber || randomDigits(ACCOUNT_LENGTH)).padStart(ACCOUNT_LENGTH, '0').slice(-ACCOUNT_LENGTH);
  const bban = BANK_CODE + acct;
  const check = generateCheckDigits(bban);
  return COUNTRY_CODE + check + bban;
}

function randomDigits(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 10);
  return s;
}

/**
 * IBAN форматыг шалгана + check digit зөв эсэхийг баталгаажуулна.
 * @returns {{ ok: boolean, reason?: string, iban?: string }}
 */
function validateIban(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'IBAN тэмдэгт мөр биш байна.' };
  const iban = raw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z0-9]+$/.test(iban)) return { ok: false, reason: 'IBAN-д зөвхөн үсэг, тоо байх ёстой.' };
  if (iban.length !== TOTAL_LENGTH) {
    return { ok: false, reason: `IBAN ${TOTAL_LENGTH} тэмдэгт байх ёстой (одоо ${iban.length}).` };
  }
  if (!iban.startsWith(COUNTRY_CODE)) {
    return { ok: false, reason: `IBAN "${COUNTRY_CODE}"-ээр эхлэх ёстой.` };
  }
  // check digit шалгалт
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const expanded = rearranged.split('').map((c) => LETTER_TO_DIGIT[c] || c).join('');
  if (mod97(expanded) !== 1) {
    return { ok: false, reason: 'Check digit буруу байна.' };
  }
  return { ok: true, iban };
}

/**
 * IBAN-ыг хүлээн авахуйц форматаар харуулна: MN58 0040 0000 0000 0000 0000
 */
function formatIban(iban) {
  const v = (iban || '').replace(/\s+/g, '').toUpperCase();
  if (v.length !== TOTAL_LENGTH) return v;
  return v.match(/.{1,4}/g).join(' ');
}

/**
 * Дансны дугаар хүлээн авах: IBAN эсвэл хуучин 12 оронтой тоо аль алиныг нь зөвшөөрнө.
 */
function validateAccountInput(raw) {
  if (typeof raw !== 'string') return 'Дансны дугаар буруу байна.';
  const cleaned = raw.replace(/\s+/g, '').trim();
  if (cleaned.length === TOTAL_LENGTH && /^[A-Z]{2}[0-9]{20}$/.test(cleaned.toUpperCase())) {
    const v = validateIban(cleaned);
    if (!v.ok) return v.reason;
    return null;
  }
  if (/^[0-9]{10,16}$/.test(cleaned)) return null;
  return 'Дансны дугаар 10-16 оронтой тоо эсвэл 22 тэмдэгт IBAN байх ёстой.';
}

function normalizeAccount(raw) {
  if (typeof raw !== 'string') return raw;
  return raw.replace(/\s+/g, '').trim().toUpperCase();
}

module.exports = {
  COUNTRY_CODE,
  BANK_CODE,
  ACCOUNT_LENGTH,
  TOTAL_LENGTH,
  generateIban,
  validateIban,
  formatIban,
  validateAccountInput,
  normalizeAccount,
};
