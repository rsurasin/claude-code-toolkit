'use strict';

// Fails on purpose: checks that the branch rules on main block a red PR.
require('node:test')('ruleset probe: fails on purpose', () => {
  throw new Error('expected failure');
});
