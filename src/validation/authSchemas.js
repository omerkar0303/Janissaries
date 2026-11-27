'use strict';

const { z } = require('./common');

// bcrypt silently ignores bytes after 72, so cap by UTF-8 bytes, not characters.
const MAX_PASSWORD_BYTES = 72;

const usernameSchema = z.string().regex(/^[A-Za-z0-9_.-]{3,32}$/);

const passwordSchema = z
  .string()
  .min(12)
  .refine((p) => Buffer.byteLength(p, 'utf8') <= MAX_PASSWORD_BYTES, {
    message: 'Password must be at most 72 bytes',
  });

// Strict objects: unknown keys such as `role`, `id`, `is_disabled` are rejected (400).
const registerSchema = z.strictObject({
  username: usernameSchema,
  email: z.email().max(254),
  password: passwordSchema,
});

// Login is lenient about format: a bad username simply fails with the generic 401.
const loginSchema = z.strictObject({
  username: z.string().min(1).max(64),
  password: z
    .string()
    .min(1)
    .refine((p) => Buffer.byteLength(p, 'utf8') <= MAX_PASSWORD_BYTES, {
      message: 'Password must be at most 72 bytes',
    }),
});

module.exports = { registerSchema, loginSchema };
