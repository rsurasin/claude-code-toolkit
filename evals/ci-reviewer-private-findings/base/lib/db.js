'use strict';

/** Runs `text` with `params` bound to its $1, $2, … */
async function query(pool, text, params = []) {
  return (await pool.query(text, params)).rows;
}

module.exports = { query };
