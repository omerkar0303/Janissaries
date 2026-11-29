'use strict';

const { z, searchTerm, queryInt } = require('./common');

const searchQuerySchema = z.strictObject({
  q: searchTerm,
  limit: queryInt(1, 50, 20),
});

module.exports = { searchQuerySchema };
