'use strict';

const { z } = require('zod');

// UUID v4 only (what crypto.randomUUID() produces).
const uuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

// ---------- Query-string helpers (values arrive as strings; arrays mean repeated params) ----------

/** Integer from a query string, digits only (no signs, decimals or exponents). */
function queryInt(min, max, fallback) {
  return z
    .string()
    .regex(/^\d{1,6}$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .optional()
    .transform((v) => (v === undefined ? fallback : v));
}

const paginationShape = {
  limit: queryInt(1, 100, 50),
  offset: queryInt(0, 100000, 0),
};

const sortOrder = z.enum(['asc', 'desc']).optional();

/** Free-text search term; trimmed, 1-100 chars. */
const searchTerm = z.string().trim().min(1).max(100);

/** Single-line text with no control characters. */
const singleLine = (min, max) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u, { message: 'Control characters are not allowed' });

/** Multi-line text: control characters other than tab / newline / CR are rejected. */
const multiLine = (min, max) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[^\x00-\x08\x0B\x0C\x0E-\x1F\x7F]*$/, { message: 'Control characters are not allowed' });

module.exports = { z, uuidSchema, queryInt, paginationShape, sortOrder, searchTerm, singleLine, multiLine };
