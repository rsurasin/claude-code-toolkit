const active = new Map();

module.exports = {
  lookup: (token) => active.get(token) || null,
  start: (token, user) => active.set(token, user),
};
