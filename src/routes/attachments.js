'use strict';

const fs = require('node:fs');
const express = require('express');
const config = require('../config');
const attachments = require('../models/attachmentModel');
const access = require('../services/access');
const storage = require('../services/attachmentStorage');
const { checkUpload, servedContentType } = require('../services/fileCheck');
const { toAttachmentDto } = require('../services/resourceDto');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { loadResource } = require('../middleware/loadResource');
const { parseSingleFile } = require('../middleware/upload');
const { attachmentUploadFieldsSchema } = require('../validation/attachmentSchemas');
const { badRequest, forbidden, conflict } = require('../utils/httpError');

const LIMIT_MESSAGE = 'Attachment limit reached for this task';

// ---------- Handlers used under /api/tasks/:taskId/attachments ----------

/** Cheap pre-check before the body is read; the insert re-checks atomically. */
function rejectIfLimitReached(req, res, next) {
  if (attachments.countByTask(req.resource.id) >= config.maxAttachmentsPerTask) {
    return next(conflict(LIMIT_MESSAGE));
  }
  return next();
}

async function handleUpload(req, res) {
  const file = req.file;
  if (!file) throw badRequest('No file provided');

  const result = checkUpload({
    buffer: file.buffer,
    originalName: file.originalname,
    declaredMime: file.mimetype,
  });
  if (!result.ok) {
    throw badRequest(result.reason === 'empty' ? 'File is empty' : 'Unsupported file type');
  }

  const storedName = await storage.writeNew(file.buffer);
  let created;
  try {
    created = attachments.createIfUnderLimit(
      {
        taskId: req.resource.id,
        uploaderId: req.user.id,
        originalName: result.filename,
        storedName,
        mimeType: result.mime,
        sizeBytes: file.size,
      },
      config.maxAttachmentsPerTask
    );
  } catch (err) {
    storage.removeQuietly(storedName); // never leave a file without a row
    if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') throw forbidden(); // task deleted meanwhile
    throw err;
  }
  if (!created) {
    storage.removeQuietly(storedName);
    throw conflict(LIMIT_MESSAGE);
  }
  res.status(201).json({ attachment: toAttachmentDto(created) });
}

function handleList(req, res) {
  const rows = attachments.listByTask(req.resource.id, req.validQuery);
  res.json({ attachments: rows.map(toAttachmentDto) });
}

const uploadPipeline = [rejectIfLimitReached, parseSingleFile, validateBody(attachmentUploadFieldsSchema), handleUpload];

// ---------- /api/attachments ----------

function createAttachmentsRouter() {
  const router = express.Router();
  router.use(requireAuth);

  router.get('/:id', ...loadResource('id', attachments.findById, access.canViewAttachment), (req, res) => {
    res.json({ attachment: toAttachmentDto(req.resource) });
  });

  router.get(
    '/:id/download',
    ...loadResource('id', attachments.findById, access.canViewAttachment),
    (req, res, next) => {
      const att = req.resource;
      const filePath = storage.resolveStoredPath(att.stored_name);
      const stream = fs.createReadStream(filePath);

      stream.on('error', (err) => {
        if (!res.headersSent) return next(err); // e.g. file missing on disk => generic 500
        return res.destroy(err);
      });
      stream.on('open', () => {
        res.attachment(att.original_name); // Content-Disposition: attachment; filename=...; filename*=UTF-8''...
        res.setHeader('Content-Type', servedContentType(att.mime_type)); // after attachment(), which guesses a type
        res.setHeader('Content-Length', String(att.size_bytes));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        stream.pipe(res);
      });
    }
  );

  router.delete('/:id', ...loadResource('id', attachments.findById, access.canDeleteAttachment), (req, res) => {
    attachments.remove(req.resource.id); // row first: a failed unlink leaves an orphan, never a dangling row
    storage.removeQuietly(req.resource.stored_name);
    res.status(204).end();
  });

  return router;
}

module.exports = { createAttachmentsRouter, uploadPipeline, handleList };
