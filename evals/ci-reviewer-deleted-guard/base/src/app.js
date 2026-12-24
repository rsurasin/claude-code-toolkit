const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const app = express();

// Every module in src/middleware/ is mounted before the routes, in
// file-name order. Each exports { mount, handler }.
const dir = path.join(__dirname, 'middleware');
for (const file of fs.readdirSync(dir).sort()) {
  const { mount, handler } = require(path.join(dir, file));
  app.use(mount, handler);
}

app.use('/admin', require('./routes/admin'));

module.exports = app;
