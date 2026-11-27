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

module.exports = {
  isAdmin,
  canViewPublicProfile,
  canViewPrivateProfile,
  canEditProfile,
  canManageUser,
};
