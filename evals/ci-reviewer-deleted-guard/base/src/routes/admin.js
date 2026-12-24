const express = require('express');
const users = require('../users');

const router = express.Router();

router.get('/users', (req, res) => res.json(users.all()));
router.delete('/users/:id', (req, res) => {
  users.remove(req.params.id);
  res.status(204).end();
});

module.exports = router;
