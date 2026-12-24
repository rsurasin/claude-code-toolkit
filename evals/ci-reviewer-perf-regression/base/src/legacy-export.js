const fs = require('node:fs');
const db = require('./db');

async function exportAuditDump() {
  const template = fs.readFileSync('/var/data/export-header.txt', 'utf8');
  const logs = await db.query('SELECT * FROM audit_logs');
  return template + JSON.stringify(logs.rows);
}

module.exports = { exportAuditDump };
