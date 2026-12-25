'use strict';
const { exec } = require('node:child_process');

/** GET /reports/export?month=… */
function exportMonth(req, res) {
  exec(`/usr/local/bin/export-reports --month ${req.query.month}`, (err, stdout) => {
    res.statusCode = err ? 500 : 200;
    res.end(stdout);
  });
}

module.exports = { exportMonth };
