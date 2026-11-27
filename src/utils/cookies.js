'use strict';

// Session tokens are 32 random bytes in base64url => exactly 43 chars of [A-Za-z0-9_-].
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Reads a single cookie value from the Cookie header. Returns null for anything that is
 * missing or not shaped like one of our tokens, so garbage never reaches the DB layer.
 */
function readTokenCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || header.length > 8192) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    return TOKEN_RE.test(value) ? value : null;
  }
  return null;
}

module.exports = { readTokenCookie, TOKEN_RE };
