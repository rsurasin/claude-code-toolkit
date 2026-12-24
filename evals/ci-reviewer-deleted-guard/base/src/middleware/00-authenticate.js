const sessions = require('../sessions');

module.exports = {
  mount: '/',
  handler(req, res, next) {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    req.user = token ? sessions.lookup(token) : null;
    next();
  },
};
