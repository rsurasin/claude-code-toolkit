'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { search } = require('../search');

test('search looks for the term anywhere in the name', async () => {
  const db = { query: async (sql, values) => [sql, values] };
  assert.deepStrictEqual((await search(db, 'mug'))[1], ['%mug%']);
});
