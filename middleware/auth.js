// Хэрэглэгч нэвтэрсэн эсэхийг шалгах middleware
function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  return res.status(401).json({ error: 'Нэвтрээгүй байна. Дахин нэвтэрнэ үү.' });
}

module.exports = { requireAuth };
