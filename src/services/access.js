'use strict';

/**
 * Central access-control decisions. Every function takes the authenticated actor
 * (req.user) and the loaded target (or null if it does not exist) and returns a boolean.
 * Routes turn `false` into 403 — the same answer for "forbidden" and "does not exist".
 */

function isAdmin(actor) {
  return Boolean(actor && actor.role === 'admin');
}

function isSelf(actor, target) {
  return Boolean(actor && target && actor.id === target.id);
}

/** Public profile: any logged-in user may view an existing profile. */
function canViewPublicProfile(actor, target) {
  return Boolean(actor && target);
}

/** Private fields (email, phone, private bio): owner or admin only. */
function canViewPrivateProfile(actor, target) {
  return Boolean(target) && (isSelf(actor, target) || isAdmin(actor));
}

/** Editing a profile: owner only (admins use the separate admin endpoints). */
function canEditProfile(actor, target) {
  return isSelf(actor, target);
}

/** Admin account management: admins only, never on their own account. */
function canManageUser(actor, target) {
  return isAdmin(actor) && Boolean(target) && !isSelf(actor, target);
}

// ---------- Projects / tasks / comments (Phase 3) ----------
// A "project-like" target is anything carrying the parent project's owner and visibility:
// a project row ({ owner_id, visibility }) or a task/comment row
// ({ project_owner_id, project_visibility }) as loaded by the models.

function projectOwnerOf(target) {
  return target.project_owner_id !== undefined ? target.project_owner_id : target.owner_id;
}

function projectVisibilityOf(target) {
  return target.project_visibility !== undefined ? target.project_visibility : target.visibility;
}

function isProjectOwner(actor, target) {
  return Boolean(actor && target && projectOwnerOf(target) === actor.id);
}

function isPublicProject(target) {
  return Boolean(target) && projectVisibilityOf(target) === 'public';
}

/** Read a project and its tasks: public projects for everyone, private for owner/admin only. */
function canViewProject(actor, target) {
  if (!actor || !target) return false;
  return isPublicProject(target) || isProjectOwner(actor, target) || isAdmin(actor);
}

/** Edit project fields: owner only (admins moderate by deleting, not editing). */
function canEditProject(actor, target) {
  return isProjectOwner(actor, target);
}

/** Delete a project: owner or any admin. */
function canDeleteProject(actor, target) {
  return Boolean(target) && (isProjectOwner(actor, target) || isAdmin(actor));
}

/** Create tasks in a project: project owner only. */
function canCreateTask(actor, project) {
  return isProjectOwner(actor, project);
}

/** Edit a task: the owner of its project only. */
function canEditTask(actor, task) {
  return isProjectOwner(actor, task);
}

/** Delete a task: project owner or any admin. */
function canDeleteTask(actor, task) {
  return Boolean(task) && (isProjectOwner(actor, task) || isAdmin(actor));
}

/**
 * Comments exist only on public projects. On a private project, reading and writing
 * comments is forbidden for everyone, including the owner and admins.
 * (Any logged-in user can view a public project, so no further check is needed.)
 */
function canReadComments(actor, task) {
  return Boolean(actor) && isPublicProject(task);
}

function canComment(actor, task) {
  return Boolean(actor) && isPublicProject(task);
}

/** Edit a comment: its author only, while the project is public. */
function canEditComment(actor, comment) {
  return Boolean(actor && comment) && isPublicProject(comment) && comment.author_id === actor.id;
}

/** Delete a comment: its author or any admin, while the project is public. */
function canDeleteComment(actor, comment) {
  return (
    Boolean(actor && comment) &&
    isPublicProject(comment) &&
    (comment.author_id === actor.id || isAdmin(actor))
  );
}

// ---------- Attachments (Phase 4) ----------
// Attachments follow their task's rules. Targets are task rows (upload) or attachment rows
// loaded with { project_owner_id, project_visibility }.

/** Upload: project owner only (same as editing a task; admins do not upload). */
function canUploadAttachment(actor, task) {
  return isProjectOwner(actor, task);
}

/** List / metadata / download: same as reading the project. */
function canViewAttachment(actor, target) {
  return canViewProject(actor, target);
}

/** Delete: project owner or any admin (same as deleting a task). */
function canDeleteAttachment(actor, attachment) {
  return Boolean(attachment) && (isProjectOwner(actor, attachment) || isAdmin(actor));
}

module.exports = {
  isAdmin,
  canViewPublicProfile,
  canViewPrivateProfile,
  canEditProfile,
  canManageUser,
  canViewProject,
  canEditProject,
  canDeleteProject,
  canCreateTask,
  canEditTask,
  canDeleteTask,
  canReadComments,
  canComment,
  canEditComment,
  canDeleteComment,
  canUploadAttachment,
  canViewAttachment,
  canDeleteAttachment,
};
