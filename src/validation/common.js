'use strict';

const { z } = require('zod');

// UUID v4 only (what crypto.randomUUID() produces).
const uuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

module.exports = { z, uuidSchema };
