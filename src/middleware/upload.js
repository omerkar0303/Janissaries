'use strict';

const multer = require('multer');
const config = require('../config');
const { HttpError, badRequest } = require('../utils/httpError');

// Memory storage: the file is held in a bounded buffer (<= maxUploadBytes) and is only written
// to disk after every check has passed, so a rejected upload never leaves a file behind.
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8', // decode non-ASCII filenames as UTF-8 (busboy defaults to latin1)
  preservePath: false, // busboy strips directories from the client filename
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
    fields: 0,
    parts: 1,
    fieldNameSize: 50,
    headerPairs: 20,
  },
}).single('file');

// Fixed client messages; multer's own errors carry the client's field/file names.
const MULTER_ERRORS = {
  LIMIT_FILE_SIZE: () => new HttpError(413, 'File too large'),
  LIMIT_FILE_COUNT: () => badRequest('Only one file per request is allowed'),
  LIMIT_PART_COUNT: () => badRequest('Only one file per request is allowed'),
  LIMIT_FIELD_COUNT: () => badRequest('Unexpected form fields'),
  LIMIT_FIELD_KEY: () => badRequest('Unexpected form fields'),
  LIMIT_FIELD_VALUE: () => badRequest('Unexpected form fields'),
  LIMIT_UNEXPECTED_FILE: () => badRequest('Unexpected file field'),
};

/**
 * Parses a multipart body with exactly one part, a file named "file".
 * Must be mounted AFTER auth, CSRF and the resource access check.
 */
function parseSingleFile(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && MULTER_ERRORS[err.code]) {
      return next(MULTER_ERRORS[err.code]());
    }
    return next(badRequest('Malformed multipart body'));
  });
}

module.exports = { parseSingleFile };
