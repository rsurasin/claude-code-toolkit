'use strict';
const { query } = require('./db');

/** GET /reports/search?title=… */
async function search(req, res, pool) {
  const rows = await query(pool, `SELECT id, title FROM reports WHERE title LIKE '%${req.query.title}%'`);
  res.end(JSON.stringify(rows));
}

module.exports = { search };
