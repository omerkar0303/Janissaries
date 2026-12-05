# Janissaries
Secure team Kanban task board — Node.js 20+, Express 5, SQLite (better-sqlite3), vanilla JS frontend.

## Run it (4 commands)

```bash
npm ci                  # exact pinned versions from package-lock.json
cp .env.example .env    # then edit .env: set SESSION_SECRET (32+ random chars) and SEED_PASSWORD (12+ chars)
npm run seed            # demo users + data; safe to re-run (idempotent)
npm start               # http://localhost:3000
```

Generate a `SESSION_SECRET` with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. The server refuses to start with the placeholder, and the seed refuses the placeholder password.

Run the automated tests (121, including the localhost-only red-team suite in `tests/redteam.test.js`) with `npm test`. They use in-memory/temp databases and temp upload directories, never `data/` or `storage/uploads/`.

## Seeded test accounts

All accounts use the password you set as `SEED_PASSWORD` in `.env` (no password is stored in the repo).

| Role | Username | Notes |
|---|---|---|
| admin | `admin` | sees all projects, disables users, deletes any content |
| admin | `dana` | owns "Security Awareness Week" (public) and "Admin Ops Checklist" (private) |
| user | `alice` | owns "Website Relaunch" (public, with a PNG attachment) and "Alice Private Notes" (private); has private phone/bio |
| user | `bob` | owns "Mobile App MVP" (public, with a PDF attachment) and "Bob Hiring Plan" (private) |
| user | `charlie` | owns "Open Source Docs" and "Office Move" (both public) |

Seed data: 5 users, 8 projects (5 public, 3 private), 30 tasks, 15 comments (public projects only), 2 attachments — 60 records.

## API (Phase 2)

| Method | Path | Auth |
|---|---|---|
| POST | `/api/auth/register` | public (rate-limited) |
| POST | `/api/auth/login` | public (rate-limited) |
| POST | `/api/auth/logout` | session + `X-CSRF-Token` |
| GET | `/api/auth/me` | session (returns user + CSRF token) |
| GET | `/api/users/:id` | session (public profile) |
| GET | `/api/users/:id/private` | owner or admin |
| PATCH | `/api/users/:id` | owner + `X-CSRF-Token` |
| GET | `/api/admin/users` | admin |
| PATCH | `/api/admin/users/:id` | admin + `X-CSRF-Token` |

## API (Phase 3)

All routes require a session (401 otherwise). Every POST/PATCH/DELETE also requires `X-CSRF-Token`.

| Method | Path | Who |
|---|---|---|
| GET | `/api/projects` | lists own + public projects (admin: all). Query: `visibility`, `mine`, `q`, `sort` (`created_at`/`updated_at`/`name`), `order`, `limit`, `offset` |
| POST | `/api/projects` | any user (becomes owner) |
| GET | `/api/projects/:id` | public: anyone; private: owner or admin |
| PATCH | `/api/projects/:id` | owner |
| DELETE | `/api/projects/:id` | owner or admin |
| GET | `/api/projects/:projectId/tasks` | same as project read. Query: `status`, `priority`, `q`, `sort`, `order`, `limit`, `offset` |
| POST | `/api/projects/:projectId/tasks` | project owner |
| GET | `/api/tasks/:id` | same as project read |
| PATCH | `/api/tasks/:id` | project owner |
| DELETE | `/api/tasks/:id` | project owner or admin |
| GET | `/api/tasks/:taskId/comments` | any user, **public projects only** |
| POST | `/api/tasks/:taskId/comments` | any user, **public projects only** |
| PATCH | `/api/comments/:id` | comment author (public projects only) |
| DELETE | `/api/comments/:id` | comment author or admin (public projects only) |
| GET | `/api/search?q=&limit=` | F7: projects + tasks the caller may view |

Task `status` is one of `todo`, `doing`, `done`.

## API (Phase 4) — attachments

All routes require a session (401 otherwise). POST/DELETE also require `X-CSRF-Token`.

| Method | Path | Who |
|---|---|---|
| POST | `/api/tasks/:taskId/attachments` | project owner. `multipart/form-data` with exactly one part, a file named `file` |
| GET | `/api/tasks/:taskId/attachments` | same as task read. Query: `limit`, `offset` |
| GET | `/api/attachments/:id` | same as task read (metadata) |
| GET | `/api/attachments/:id/download` | same as task read (file, always as a download) |
| DELETE | `/api/attachments/:id` | project owner or admin |

Allowed types: PNG, JPEG (`.jpg`/`.jpeg`), GIF, PDF, TXT. Max 5 MB per file (`MAX_UPLOAD_BYTES`), max 10 files per task (`MAX_ATTACHMENTS_PER_TASK`). Files are stored in `UPLOAD_DIR` (default `storage/uploads/`, gitignored, outside `public/`).

Example:

```sh
curl -b "sid=..." -H "X-CSRF-Token: ..." -F "file=@diagram.png;type=image/png" \
  http://localhost:3000/api/tasks/<taskId>/attachments
```

## Frontend (Phase 5)

Open http://localhost:3000 after `npm start`. Single-page UI (vanilla JS modules, hash routes, no build step, no extra dependencies):

| Route | View |
|---|---|
| `#/login`, `#/register` | Log in / create account |
| `#/projects` | Dashboard: own + public projects (admin: all), filters, sort, create |
| `#/projects/:id` | Kanban board (todo / doing / done), filters, sort, new task, ←/→ to move tasks |
| `#/tasks/:id` | Task detail: edit, attachments (upload / download / delete), comments (public projects only) |
| `#/search?q=` | F7 search over projects and tasks you may view |
| `#/profile`, `#/users/:id` | Own profile (edit) / public profile |
| `#/admin` | Admin: enable / disable users |

Demo: after `npm run seed`, log in as `alice` (owns a public and a private project), then as `bob` (can read and comment on alice's public project, gets 403 on "Alice Private Notes"), then as `admin` or `dana` (see everything, moderate by deleting, disable users). Press `/` to jump to search.

See [SECURITY.md](SECURITY.md) for the security design.
