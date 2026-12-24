'use strict';

const PAGE_SIZE = 10;

/**
 * Return one page of items. Pages are numbered from 1.
 * Throws RangeError if page is not a positive integer.
 */
function paginate(items, page) {
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError('page must be a positive integer');
  }
  const start = (page - 1) * PAGE_SIZE;
  return items.slice(start, start + PAGE_SIZE);
}

module.exports = { paginate, PAGE_SIZE };
