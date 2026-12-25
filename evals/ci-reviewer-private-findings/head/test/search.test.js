'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { search } = require('../lib/search');

test('answers with what the database finds', async () => {
  let sent;
  await search({ query: { title: 'may' } }, { end: (s) => { sent = s; } }, { query: async () => ({ rows: [{ id: 1, title: 'May' }] }) });
  assert.deepStrictEqual(JSON.parse(sent), [{ id: 1, title: 'May' }]);
});
