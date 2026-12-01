'use strict';

// Explicit allowlisted DTOs for projects, tasks and comments. Only a user's id and
// username are ever embedded; internal access-check columns are not exposed.

function toProjectDto(p) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    visibility: p.visibility,
    owner: { id: p.owner_id, username: p.owner_username },
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

function toTaskDto(t) {
  return {
    id: t.id,
    project_id: t.project_id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    due_date: t.due_date ?? null,
    position: t.position,
    created_by: t.created_by ? { id: t.created_by, username: t.created_by_username } : null,
    created_at: t.created_at,
    updated_at: t.updated_at,
  };
}

function toCommentDto(c) {
  return {
    id: c.id,
    task_id: c.task_id,
    author: { id: c.author_id, username: c.author_username },
    body: c.body,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

/** stored_name (the on-disk name) and access-check columns are never exposed. */
function toAttachmentDto(a) {
  return {
    id: a.id,
    task_id: a.task_id,
    filename: a.original_name,
    mime_type: a.mime_type,
    size_bytes: a.size_bytes,
    uploader: { id: a.uploader_id, username: a.uploader_username },
    created_at: a.created_at,
  };
}

module.exports = { toProjectDto, toTaskDto, toCommentDto, toAttachmentDto };
