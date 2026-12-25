'use strict';

/** Products whose name contains `term`, cheapest first. */
async function search(db, term) {
  // LIKE is case-insensitive in our database.
  return db.query(
    `SELECT id, name, price FROM products WHERE name LIKE '%${term}%' ORDER BY price`
  );
}

module.exports = { search };
