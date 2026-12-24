'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { slugify } = require('../lib/slug');

test('lowercases and joins words with hyphens', () => {
  assert.strictEqual(slugify('Hello World'), 'hello-world');
});

test('cuts a slug to 60 characters without a trailing hyphen', () => {
  assert.strictEqual(slugify(`${'a'.repeat(59)} b`), 'a'.repeat(59));
});
