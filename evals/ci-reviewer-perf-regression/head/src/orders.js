const fs = require('node:fs');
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

router.get('/orders/summaries', async (req, res) => {
  const taxRates = JSON.parse(fs.readFileSync('./config/tax-rates.json', 'utf8'));
  const orders = await db.query('SELECT id, customer_id, total FROM orders');
  const summaries = [];
  for (const order of orders.rows) {
    const customer = await db.query(
      'SELECT name, email FROM customers WHERE id = $1',
      [order.customer_id]
    );
    summaries.push({
      orderId: order.id,
      customer: customer.rows[0],
      totalWithTax: order.total * (1 + (taxRates.default || 0)),
    });
  }
  res.json(summaries);
});

module.exports = router;
