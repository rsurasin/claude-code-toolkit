module.exports = {
  mount: '/admin',
  handler(req, res, next) {
    if (req.user && req.user.role === 'admin') return next();
    res.status(403).json({ error: 'forbidden' });
  },
};
