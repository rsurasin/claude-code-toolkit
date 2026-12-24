const express = require('express');
const db = require('./db');

const router = express.Router();

router.get('/orders', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 25, 100);
  const result = await db.query(
    'SELECT id, customer_id, total FROM orders ORDER BY id DESC LIMIT $1',
    [limit]
  );
  res.json(result.rows);
});

module.exports = router;
