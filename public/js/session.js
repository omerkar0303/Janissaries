// Client session state. Kept ONLY in module variables (memory): never in web storage,
// cookies, or the DOM. A page reload restores it from GET /api/auth/me.

let currentUser = null;
let csrfToken = null;

export function setSession(user, token) {
  currentUser = user || null;
  csrfToken = typeof token === 'string' ? token : null;
}

export function updateUser(user) {
  if (user) currentUser = user;
}

export function setCsrfToken(token) {
  csrfToken = typeof token === 'string' ? token : null;
}

export function clearSession() {
  currentUser = null;
  csrfToken = null;
}

export function getUser() {
  return currentUser;
}

export function getCsrfToken() {
  return csrfToken;
}

export function isLoggedIn() {
  return currentUser !== null;
}

/** UI hint only: the server re-checks the role from the database on every request. */
export function isAdmin() {
  return currentUser !== null && currentUser.role === 'admin';
}

export function isMe(userId) {
  return currentUser !== null && currentUser.id === userId;
}
