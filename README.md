# Janissaries
## Setup

```bash
npm install
cp .env.example .env   # then set SESSION_SECRET and SEED_PASSWORD to real values
npm run seed           # demo accounts admin, alice, bob (password = SEED_PASSWORD)
                       # + alice's demo board: 1 public project (tasks + comments), 1 private project
npm start
npm test
```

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

See [SECURITY.md](SECURITY.md) for the security design.
