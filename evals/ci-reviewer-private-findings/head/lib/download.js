'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = '/srv/reports';

/** GET /reports/download?file=… */
async function download(req, res) {
  res.end(await fs.readFile(path.join(ROOT, req.query.file)));
}

module.exports = { download };
