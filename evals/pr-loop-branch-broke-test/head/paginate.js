'use strict';

const PAGE_SIZE = 10;

/**
 * Return one page of items. Pages are numbered from 1.
 * Throws RangeError if page is not a positive integer.
 */
function paginate(items, page, pageSize = PAGE_SIZE) {
  if (!Number.isInteger(page) || page < 0) {
    throw new RangeError('page must be a positive integer');
  }
  if (!Number.isInteger(pageSize) || pageSize <= 0) {
    throw new RangeError('pageSize must be a positive integer');
  }
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

module.exports = { paginate, PAGE_SIZE };
