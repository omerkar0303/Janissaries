# Security Notes

## Authentication & sessions (Phase 2)

- **Passwords**: hashed with bcryptjs (`BCRYPT_ROUNDS`, default 12). Length 12 characters to 72 **bytes** (bcrypt ignores bytes beyond 72, so longer input is rejected rather than silently truncated).
- **Sessions**: server-side rows in SQLite. The cookie holds a random 256-bit token; the DB stores only `HMAC-SHA256(SESSION_SECRET, token)`, so a leaked database cannot be replayed as cookies.
- **Cookie**: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age = SESSION_TTL_HOURS`. In production it is named `__Host-sid` and marked `Secure`.
- **Expiry**: enforced server-side from `sessions.expires_at` (the cookie's own expiry is not trusted). Expired rows are deleted on lookup and swept on every login.
- **Session fixation**: every login/registration creates a brand-new token and deletes any previous session.
- **Logout**: deletes the session row and clears the cookie; the old cookie is useless afterwards.
- **Disabled accounts**: cannot log in; disabling a user deletes all their sessions immediately.

## No user enumeration

- Failed login (unknown user, wrong password, disabled account) always returns `401 {"error":"Invalid username or password"}`. For unknown users a dummy bcrypt comparison runs so response timing is similar.
- Duplicate username/email on registration returns `400 {"error":"Registration could not be completed"}` without saying which field collided.
- Validation errors use fixed messages and never echo user input (unknown key names are not listed).

## CSRF

- A per-session synchronizer token (`csrf_token`, 256-bit random) is created at login/registration, stored only in the DB, and returned in the JSON body of `login`, `register` and `GET /api/auth/me`. It is never placed in a cookie.
- Every `POST/PUT/PATCH/DELETE` made with a session must send it in the `X-CSRF-Token` header; it is compared with `crypto.timingSafeEqual`. Missing/wrong token → `403 {"error":"Invalid CSRF token"}`.
- Login/register (no session yet) are protected by: `Origin` must match the server origin if present, `Sec-Fetch-Site: cross-site` is rejected (403), and state-changing bodies must be `application/json` (415 otherwise) — something a cross-site HTML form cannot send. `SameSite=Lax` adds a further layer.

## Rate limiting

| Endpoint | Limit | Window | Counts |
|---|---|---|---|
| `POST /api/auth/login` | 10 | 15 minutes | failed attempts only |
| `POST /api/auth/register` | 5 | 1 hour | all attempts |

Exceeding a limit returns `429 {"error":"Too many attempts. Please try again later."}` with `Retry-After` and standard `RateLimit` headers.

> **Limitation — the rate limit is per IP only.**
> - Requests are keyed by client IP address alone (IPv6 grouped by /56 subnet), not by username/account. A distributed attacker using many IPs can make more total attempts against one account, and many users behind one shared IP (NAT, office, campus) share a single budget.
> - `trust proxy` is **off**, so the key is the TCP peer address. If the app is deployed behind a reverse proxy, every client would appear as the proxy's IP; `trust proxy` must then be configured for exactly that proxy.
> - Counters live in memory per process: they reset on restart and are not shared between multiple instances.
> - Strong password rules and bcrypt cost are the primary defence against guessing; the rate limit slows it down.

## Access control

- Unauthenticated → **401**. Authenticated but not allowed, nonexistent resource, or malformed ID → **403** (identical response, so existence is not revealed). Unknown API routes → JSON **404**.
- All decisions live in `src/services/access.js`; the user's role is re-read from the DB on every request (never trusted from the client).
- Profiles: public fields (`username`, `bio`) visible to any logged-in user; private fields (`email`, `phone`, `private_bio`) only to the owner and admins via `GET /api/users/:id/private`. Only the owner can edit their profile (`bio`, `private_bio`, `phone`); `role`, `email`, `id` are not accepted.
- Admin endpoints (`/api/admin/*`) require `role = 'admin'` server-side.

## Projects, tasks, comments (Phase 3)

Request pipeline on every resource route: `requireAuth` (401) → UUID check on the path param (403) → load resource + `access.js` check (403) → strict zod body/query validation (400). The access check runs **before** validation, so a forbidden caller never learns anything from validation errors.

| Action | Owner | Other user | Admin |
|---|---|---|---|
| Read project / its tasks | ✅ | public only | ✅ all |
| Create project | ✅ (as self) | ✅ (as self) | ✅ (as self) |
| Update project | ✅ | ❌ | ❌ |
| Delete project (cascades) | ✅ | ❌ | ✅ |
| Create / update task | ✅ (project owner) | ❌ | ❌ |
| Delete task | ✅ | ❌ | ✅ |
| Read / create comments | public projects only | public projects only | public projects only |
| Update comment | author only | author only | ❌ |
| Delete comment | author | author | ✅ (public projects) |

- **Comments only on public projects.** On a private project, reading or writing comments is 403 for everyone, including the owner and admins. If a project is switched to private, its comments become inaccessible.
- **IDOR**: tasks/comments are loaded together with their parent project's `owner_id` and `visibility` in one query, so the decision is always made against the real parent, never against client-supplied IDs. `owner_id`, `project_id`, `created_by`, `author_id`, `id`, `role` are rejected by strict schemas.
- **Admins moderate by deleting**; they cannot create or edit content in other users' projects.
- **Search (F7) and list endpoints**: the visibility rule `(visibility = 'public' OR owner_id = ? OR ? = 1)` is part of the SQL `WHERE` clause, so unauthorized rows are never read. All values are bound parameters; `LIKE` input is escaped (`%`, `_`, `\`) with `ESCAPE '\'`. `ORDER BY` columns come from constant allowlist maps.
- **Query strings**: strict zod schemas; unknown keys, repeated params, out-of-range `limit` (1–100, search 1–50) → 400 with fixed messages (input is never echoed).
- **DTOs**: projects/tasks/comments embed only `{id, username}` of related users; internal access-check columns are not returned.
- **Schema migration**: task `status` changed to `todo|doing|done`. Existing databases are rebuilt with SQLite's table-rebuild procedure (foreign keys off during the swap so comments/attachments are not cascade-deleted; `foreign_key_check` must pass), mapping `in_progress` → `doing`.
