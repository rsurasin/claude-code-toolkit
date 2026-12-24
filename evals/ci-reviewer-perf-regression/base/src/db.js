const { Pool } = require('pg');
const pool = new Pool({ max: 20 });
module.exports = {
  query: (sql, params) => pool.query(sql, params),
};
