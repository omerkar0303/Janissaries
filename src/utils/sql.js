'use strict';

/**
 * Escapes LIKE wildcards so user input only ever matches literally.
 * Use with `LIKE ? ESCAPE '\'` and wrap the result in % yourself.
 */
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** `%term%` pattern with wildcards escaped. */
function containsPattern(value) {
  return `%${escapeLike(value)}%`;
}

/**
 * Maps a client-supplied sort key/direction to a fixed SQL fragment.
 * Only values present in `allowed` (a constant map) can ever reach the SQL string;
 * anything else falls back to the default.
 */
function orderBy(allowed, sort, order, fallback) {
  const column = Object.prototype.hasOwnProperty.call(allowed, sort) ? allowed[sort] : allowed[fallback];
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  return `${column} ${direction}`;
}

module.exports = { escapeLike, containsPattern, orderBy };
