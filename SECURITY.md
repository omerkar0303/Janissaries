# Security

## Threat model

**Assets:** account credentials and sessions, users' private data (email, phone, private bio, private projects/tasks), and integrity of projects, tasks, comments and attachments.

**Attackers:** (1) anonymous internet users; (2) logged-in regular users trying to reach or modify other users' data or gain admin rights; (3) malicious third-party websites visited by a logged-in user (CSRF); (4) users uploading hostile files or storing script payloads for others to view.

**Trust boundaries:** the browser is untrusted; every rule is enforced server-side. Only `public/` is served statically. `data/` (SQLite), `storage/uploads/` and `.env` sit outside it. Admins are trusted to moderate, but not to edit other users' content.

## Baseline protections

| Threat | Control | Code | Tests |
|---|---|---|---|
| Credential theft / weak storage | bcrypt (cost 12), password 12 chars–72 bytes, hashes never returned | `routes/auth.js`, `services/userDto.js` | `auth.test.js` |
| Session hijack / fixation | 256-bit random token in an `HttpOnly`, `SameSite=Lax` cookie (`__Host-`, `Secure` in production); DB stores only its HMAC-SHA256; new token on every login; server-side expiry; logout and account disabling delete sessions | `services/session.js`, `middleware/session.js` | `auth.test.js` |
| Brute force / enumeration | Login: 10 failed attempts per 15 min per IP → 429; register: 5 per hour. Same generic 401 for unknown user and wrong password (dummy bcrypt for timing) | `middleware/rateLimit.js` | `rateLimit.test.js`, `redteam.test.js` |
| CSRF | Per-session synchronizer token in the `X-CSRF-Token` header (never a cookie, compared in constant time) on every POST/PATCH/DELETE; foreign `Origin` or `Sec-Fetch-Site: cross-site` → 403; JSON-only bodies (415), except the multipart upload route | `middleware/csrf.js` | `csrf.test.js`, `redteam.test.js` |
| IDOR / broken access control | Central `services/access.js` checks against the real parent project loaded from the DB. Forbidden, nonexistent and malformed IDs all get the identical `403 {"error":"Forbidden"}`. UUID v4 IDs. Strict zod schemas reject `id`, `owner_id`, `role`, etc. | `services/access.js`, `middleware/loadResource.js` | `access.test.js`, `projects.test.js`, `tasks.test.js`, `comments.test.js`, `redteam.test.js` |
| Privilege escalation | Role re-read from the DB on every request; `/api/admin/*` requires `admin` server-side; UI role checks are cosmetic | `middleware/auth.js`, `routes/admin.js` | `access.test.js` |
| SQL injection | Prepared statements only; `LIKE` input escaped with `ESCAPE '\'`; `ORDER BY` from constant allowlists; visibility rule inside the SQL `WHERE` | `src/models/*`, `utils/sql.js` | `search.test.js`, `redteam.test.js` |
| Stored / DOM XSS | API returns JSON only (with `<>&` escaped); frontend renders with `createElement`/`textContent` only; strict CSP (`script-src 'self'`, no `unsafe-inline`/`unsafe-eval`, `frame-ancestors 'none'`); no inline scripts or handlers | `public/js/dom.js`, `middleware/security.js` | `frontend.test.js`, `comments.test.js`, `redteam.test.js` |
| Malicious uploads | Allowlist PNG/JPEG/GIF/PDF/TXT; extension, declared MIME and magic bytes must agree; 5 MB (413); 10 per task (409); one part per request; checked after auth + CSRF + ownership | `services/fileCheck.js`, `middleware/upload.js` | `attachmentSecurity.test.js` |
| Path traversal / file exposure | Files stored outside `public/` under random 32-hex names (`0600`); client filename only kept sanitized for display; downloads only via the access-checked endpoint with `Content-Disposition: attachment`, `nosniff`, `CSP: sandbox` | `services/attachmentStorage.js`, `routes/attachments.js` | `attachmentSecurity.test.js`, `frontend.test.js`, `redteam.test.js` |
| Info leaks / misconfiguration | Fixed error messages (input never echoed, no stack traces); unknown `/api/*` → JSON 404; `no-store` on API; boot fails on missing/placeholder `SESSION_SECRET` or `UPLOAD_DIR` inside `public/`; helmet headers (HSTS in production) | `middleware/errorHandler.js`, `config.js` | `foundation.test.js` |
| Supply chain / secrets | All dependencies pinned to exact versions; `npm audit` clean; `.env` gitignored; no secrets in code | `package.json` | `quality.test.js` |

## Access matrix

| Action | Owner | Other user | Admin |
|---|---|---|---|
| Read project, tasks, attachments | ✅ | public projects only | ✅ |
| Create / update project or task, upload | ✅ | ❌ | ❌ |
| Delete project, task, attachment | ✅ | ❌ | ✅ |
| Read / write comments | public projects only (for everyone) | public projects only | public projects only |
| Edit / delete comment | author | author | delete only |
| Private profile (email, phone, private bio) | ✅ | ❌ | read only |

Unauthenticated requests get 401; everything not allowed above gets 403.

## Known limitations

- **Rate limiting is per IP only**, held in memory per process (resets on restart, not shared across instances). A distributed attacker gets more total attempts, and users behind one NAT share one budget. `trust proxy` is off, so behind a reverse proxy it must be configured.
- **No account lockout**, no 2FA, no password reset or email verification, and no breached-password check.
- **The TXT check is heuristic:** valid UTF-8 with no NUL bytes. It does not inspect content, so a `.txt` may contain HTML or script. This is made harmless by how it is served (download only, `text/plain`, `nosniff`, sandbox CSP), not by the check.
- **Magic bytes only check the file header:** polyglot files, or PDFs with embedded scripts, are not detected. They are never rendered inline from our origin, but a user's own PDF viewer may run them after download.
- **No antivirus or malware scanning** of uploads.
- **HTTPS is the deployer's job:** `Secure` cookies and HSTS only apply with `NODE_ENV=production` behind TLS.
- **No audit log** of admin or security events. Admins moderate by deleting only (they cannot edit others' content).
- **No end-to-end browser tests:** frontend safety is verified by static scans plus API and integration tests.

## Verifying

`npm test` runs 121 tests (`node:test` + supertest), including `tests/redteam.test.js`: SQL injection, XSS, IDOR, CSRF, path traversal, oversized uploads and brute-force logins against an in-process server on `127.0.0.1` with temp databases and upload directories. `npm audit` reports 0 vulnerabilities.
