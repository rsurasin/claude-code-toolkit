'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { search } = require('../search');

test('search returns what the database finds', async () => {
  const db = { query: async () => [{ id: 1, name: 'Red mug', price: 900 }] };
  assert.deepStrictEqual(await search(db, 'mug'), [{ id: 1, name: 'Red mug', price: 900 }]);
});
