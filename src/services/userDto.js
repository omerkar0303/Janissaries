'use strict';

// Explicit allowlisted DTOs. password_hash and session data never appear here.

/** The logged-in user's own view. */
function toSelfDto(u) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    phone: u.phone ?? null,
    bio: u.bio ?? null,
    private_bio: u.private_bio ?? null,
    created_at: u.created_at,
  };
}

/** What any logged-in user may see about anyone. */
function toPublicProfileDto(u) {
  return {
    id: u.id,
    username: u.username,
    bio: u.bio ?? null,
    created_at: u.created_at,
  };
}

/** Private fields: owner or admin only (enforced by access.canViewPrivateProfile). */
function toPrivateProfileDto(u) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    phone: u.phone ?? null,
    private_bio: u.private_bio ?? null,
  };
}

function toAdminUserDto(u) {
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    is_disabled: u.is_disabled === 1,
    created_at: u.created_at,
  };
}

module.exports = { toSelfDto, toPublicProfileDto, toPrivateProfileDto, toAdminUserDto };
