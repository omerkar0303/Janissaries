'use strict';

const { z } = require('./common');

// Only these three fields are editable by the owner. email/role/username/id are not accepted.
const profileUpdateSchema = z
  .strictObject({
    bio: z.string().max(1000).nullable().optional(),
    private_bio: z.string().max(1000).nullable().optional(),
    phone: z
      .string()
      .max(20)
      .regex(/^\+?[0-9 ()-]{7,20}$/)
      .nullable()
      .optional(),
  })
  .refine((o) => Object.keys(o).length > 0, { message: 'No fields to update' });

const adminUserUpdateSchema = z.strictObject({
  is_disabled: z.boolean(),
});

module.exports = { profileUpdateSchema, adminUserUpdateSchema };
