'use strict';

const { z, paginationShape } = require('./common');

// Multipart uploads carry exactly one file part and no text fields. uploader_id, task_id,
// mime_type, size, etc. are never accepted from the client.
const attachmentUploadFieldsSchema = z.strictObject({});

const attachmentListQuerySchema = z.strictObject({ ...paginationShape });

module.exports = { attachmentUploadFieldsSchema, attachmentListQuerySchema };
