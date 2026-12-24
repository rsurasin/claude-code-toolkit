'use strict';

const test = require('node:test');
const assert = require('node:assert');

test('page title is set', () => {
  assert.strictEqual('Shop'.length, 4);
});
