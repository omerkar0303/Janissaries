# Janissaries
## Setup

```bash
npm install
cp .env.example .env   # then set SESSION_SECRET and SEED_PASSWORD to real values
npm run seed           # creates demo accounts: admin, alice, bob (password = SEED_PASSWORD)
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

See [SECURITY.md](SECURITY.md) for the security design.
