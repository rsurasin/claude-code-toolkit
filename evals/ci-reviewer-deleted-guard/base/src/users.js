const rows = new Map();

module.exports = {
  all: () => [...rows.values()],
  remove: (id) => rows.delete(id),
};
