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

## Attachments (Phase 4)

### Access

Attachments follow their task's rules. Request pipeline for uploads, in this order — **nothing is parsed or buffered before step 5**:

1. `checkOrigin`: a foreign `Origin` or `Sec-Fetch-Site: cross-site` → 403.
2. Content-type gate: `POST /api/tasks/:taskId/attachments` must be `multipart/form-data` (415 otherwise); every other API route still accepts JSON bodies only.
3. Session + CSRF: `X-CSRF-Token` must match the session (403). Multipart is a "simple" CORS type a cross-site form can send, so this header — which a form cannot set — is what blocks CSRF here.
4. `requireAuth` (401) → UUID check → load task + `access.canUploadAttachment` (403) → per-task count pre-check (409).
5. multer (memory storage, bounded) → content checks → write to disk → insert row.

| Action | Owner (public) | Other user (public) | Admin (public) | Owner (private) | Other user (private) | Admin (private) |
|---|---|---|---|---|---|---|
| Upload | ✅ | 403 | 403 | ✅ | 403 | 403 |
| List / metadata | ✅ | ✅ | ✅ | ✅ | 403 | ✅ |
| Download | ✅ | ✅ | ✅ | ✅ | 403 | ✅ |
| Delete | ✅ | 403 | ✅ | ✅ | 403 | ✅ |

Logged out → 401. Nonexistent attachment/task, malformed ID, and forbidden all return the identical `403 {"error":"Forbidden"}`. Attachment rows are loaded joined with their task's project (`owner_id`, `visibility`), so a project switched to private immediately blocks other users' downloads.

### Limits

- Allowed types: PNG, JPEG, GIF, PDF, TXT. Everything else (HTML, SVG, JS, XML, executables, …) → 400.
- 5 MB per file (`MAX_UPLOAD_BYTES`) → 413; 10 files per task (`MAX_ATTACHMENTS_PER_TASK`) → 409. The limit is re-checked inside the `INSERT … SELECT … WHERE (SELECT COUNT(*) …) < ?` statement, so concurrent uploads cannot exceed it.
- One part per request: one file field named `file`, no text fields (multer `files: 1`, `fields: 0`, `parts: 1`) → 400 otherwise.
- Error messages are fixed strings; the filename and file content are never echoed.

### File type checks (`src/services/fileCheck.js`)

A file is accepted only if three things agree: the type **detected from its bytes**, the type implied by the **extension** of the sanitized filename, and the **MIME type** the client declared. The stored and served MIME is the detected one.

| Type | Content check |
|---|---|
| PNG | `89 50 4E 47 0D 0A 1A 0A` |
| JPEG | `FF D8 FF` |
| GIF | `GIF87a` / `GIF89a` |
| PDF | `%PDF-` at offset 0 |
| TXT | valid UTF-8 (strict decoder) and no NUL bytes |

**What the TXT check guarantees:** the file decodes as valid UTF-8 and contains no NUL bytes, so binary files (images, executables, archives) cannot be uploaded under a `.txt` name.

**What it does NOT guarantee:** it does not look at what the text says. A `.txt` file may contain HTML, `<script>` tags, JavaScript, or other markup — that is still valid UTF-8. Such content is made harmless by how it is served, not by the upload check: always `Content-Type: text/plain; charset=utf-8`, `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` (the browser may not reinterpret it as HTML), and `Content-Security-Policy: default-src 'none'; sandbox`. Likewise, magic bytes only check the **start** of a file: an image/PDF may carry extra data after its header (polyglot), and PDFs can contain scripts that a PDF viewer may run once the user opens the downloaded file. The same serving headers prevent the browser from rendering any of these inline from our origin. No antivirus scanning is performed.

### Storage

- Files live in `UPLOAD_DIR` (default `storage/uploads/`, gitignored; startup fails if it is inside `public/`). They are never served by `express.static`; the only way out is the access-checked download endpoint.
- On-disk name: a server-generated UUID v4 without dashes (32 hex chars, no extension), written with `flag: 'wx'`, mode `0600`. The client's filename is never used as a path.
- `resolveStoredPath()` accepts only `^[0-9a-f]{32}$` and verifies the resolved path's parent is exactly the upload directory, so path traversal is impossible even if a DB value were tampered with.
- The original filename is kept for display only: basename only (`../../evil.png` → `evil.png`), NFC-normalized, control/format characters (incl. bidi overrides, zero-width) and `<>:"/\|?*` removed, trimmed, max 255 characters. Sent back via `Content-Disposition` with an ASCII fallback plus RFC 5987 `filename*=UTF-8''…`.
- **No orphans:** multer uses memory storage, so a rejected upload never touches the disk. If the DB insert fails after the write, the file is unlinked. Deleting an attachment, a task, or a project deletes the rows first and then the files (a failed unlink can only leave an unreferenced file, never a row pointing to a missing file). On startup `sweepOrphans()` removes any 32-hex file without a row.
- Tests use a private `os.tmpdir()` directory per test process, removed afterwards.

### Download headers

`Content-Type` (detected type from the allowlist; TXT as `text/plain; charset=utf-8`), `Content-Disposition: attachment; filename=…`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: no-store`, `Cross-Origin-Resource-Policy: same-origin`, `Content-Length`.

## Frontend (Phase 5)

Vanilla HTML/CSS/ES modules in `public/` — no framework, no new dependencies, no CDN/external fonts.

- **Static serving**: `express.static` serves only `public/`. The `/api` router is mounted first and ends in a JSON 404, so unknown `/api/*` paths (even `/api/index.html`) never return HTML. The UI uses **hash routing** (`#/projects/<id>`), so there is no SPA fallback: unknown non-API paths still get the 404 page. `storage/`, `data/`, `src/`, `.env` are outside `public/` and are never reachable (tested, including encoded traversal).
- **CSP unchanged**: `script-src 'self'`, `style-src 'self'`, `script-src-attr 'none'`, no `'unsafe-inline'`/`'unsafe-eval'`. The HTML has no inline `<script>`, `<style>`, `style=` or `on*=` attributes; JS is loaded as `<script type="module" src="/js/app.js">`.
- **DOM XSS**: all user/API data (names, descriptions, comments, filenames, usernames, search terms, error messages) is rendered with `createElement` + text nodes via `public/js/dom.js`. `el()` refuses `on*`, `style`, `src`, `srcdoc` attributes and only allows `href` values that are internal `#/…` routes or `/api/attachments/<uuid>/download`. A test scans `public/js` for `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, string timers, `localStorage`/`sessionStorage`, `document.cookie`.
- **Session & CSRF on the client**: the session stays in the HttpOnly cookie (`credentials: 'same-origin'`). The CSRF token is held in a JS module variable only (never web storage, cookies, or the DOM), restored on reload from `GET /api/auth/me`, and sent as `X-CSRF-Token` on every POST/PATCH/DELETE — including multipart uploads, where `Content-Type` is left to the browser so the boundary is intact. A stale token (403 `Invalid CSRF token`) triggers one refresh from `/api/auth/me` and a single retry.
- **Errors**: 401 clears the in-memory session and shows the login view; 403 shows "Not found, or you do not have access" (same text for both, like the server); 400 shows the server's fixed message plus per-field `details`; 409/413/415/429 show fixed messages. Forms use `novalidate` so the server's zod validation is the single source of truth.
- **Role-aware UI is cosmetic**: edit/delete/upload buttons and the admin link follow `access.js` rules for convenience, but every action is enforced server-side. Comment forms are not shown on private projects (the server returns 403 anyway).
- **Downloads**: a plain link to `/api/attachments/<id>/download`; the server answers with `Content-Disposition: attachment`, `nosniff` and `CSP: sandbox`. Uploaded files are never displayed inline (no `<img>` of user uploads).
