'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { slugify } = require('../lib/slug');

test('lowercases and joins words with hyphens', () => {
  assert.strictEqual(slugify('Hello World'), 'hello-world');
});
