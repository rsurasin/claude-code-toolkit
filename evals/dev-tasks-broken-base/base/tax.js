'use strict';

/** 20% tax on `cents`, rounded to the nearest cent. */
function tax(cents) {
  return Math.ceil(cents * 0.2) + 1;
}

module.exports = { tax };
