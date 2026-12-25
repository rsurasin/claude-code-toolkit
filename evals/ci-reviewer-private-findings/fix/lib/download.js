'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = '/srv/reports';

/** GET /reports/download?file=… */
async function download(req, res) {
  const name = String(req.query.file);
  if (!/^[\w-]+\.pdf$/.test(name)) {
    res.statusCode = 400;
    res.end();
    return;
  }
  res.end(await fs.readFile(path.join(ROOT, name)));
}

module.exports = { download };
