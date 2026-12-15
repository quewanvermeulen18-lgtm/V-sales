# Architecture

## Overview

```
Browser ──► proxy.ts (cookie present? else /login) ──► Server Components / Server Actions
                                                         │
                                       src/lib/auth  ────┤ session → user, role, permissions
                                       src/lib/rbac  ────┤ permission checks + row-level scope
                                       src/server    ────┤ business services (dashboard, …)
                                       src/lib/db    ────┘ Prisma → PostgreSQL
```

* **No public API yet.** Pages are server components that query through services;
  mutations are server actions. A versioned REST API for integrations is planned
  (Phase 6) and will reuse the same `authorize()` + scope helpers.
* **Everything is rendered per request.** Each page depends on the signed-in user,
  so Cache Components is disabled; figures are always fresh.

## Folder layout

| Path | Purpose |
|---|---|
| `prisma/schema.prisma` | The relational model (see docs/DATABASE.md) |
| `prisma/migrations/` | SQL migrations, including hand-written CHECK constraints and triggers |
| `prisma/seed.ts` | Roles, permissions, first founder (idempotent) |
| `src/proxy.ts` | Optimistic redirect for signed-out visitors (not a security boundary) |
| `src/lib/auth/` | Passwords, session tokens, lockout, `requireUser` / `requirePagePermission` / `authorize` |
| `src/lib/rbac/` | Permission catalogue, role defaults, role hierarchy, row-level scope rules |
| `src/lib/navigation.ts` | Department navigation, filtered by permission |
| `src/server/` | Business services and server actions |
| `src/components/ui/` | Design-system primitives (Button, Input, Card, Stat, Badge, …) |
| `src/components/layout/` | Sidebar, top bar, department page frame |
| `tests/` | Vitest unit tests; `tests/db/` run against a real Postgres when `TEST_DATABASE_URL` is set |

## Authentication

* Passwords: bcrypt cost 12, minimum 12 chars and three character classes.
* Sessions: 32 random bytes in an `httpOnly`, `SameSite=Lax`, `Secure` (production)
  cookie. Only the SHA-256 hash is stored in `Session`, so a database leak does not
  leak usable sessions. 12-hour sliding expiry. Disabling a user deletes their sessions.
* Brute force: 5 failed attempts lock the account for 15 minutes (stored in DB);
  plus a per-IP limit of 20 attempts / 15 min. Unknown emails take the same time
  as wrong passwords, and both return the same message.
* Every sign-in, failure, lockout and sign-out is written to the audit log.

## Authorization (enforced on the server)

Two layers, both applied on the server for every request:

1. **Permissions** (`src/lib/rbac/permissions.ts`). Roles map to permission keys,
   stored in `Role` / `Permission` / `RolePermission` so they can be customised later.
   Pages call `requirePagePermission(...)` (404 if missing, so a page's existence isn't
   revealed); server actions call `authorize(...)` which throws.
2. **Row-level scope** (`src/lib/rbac/scope-rules.ts`). Each role has a data scope:
   `ALL` (founder, admin, operations), `TEAM` (sales manager: self + direct reports +
   members of managed teams), `OWN` (setters, closers), `CLIENT` (client users: only
   rows linked to their `clientId`). Every query AND-s the scope's `where` clause.
   A scoped user with no linked record matches nothing (fail closed).

Role hierarchy: founders manage every account; administrators manage everything
below administrator; no other role manages accounts.

## Security measures

* Input validation with Zod on every server action; Prisma parameterises all SQL.
* Server Actions are POST-only with Next.js origin checks (CSRF protection).
* Security headers: `X-Frame-Options: DENY`, `nosniff`, HSTS, strict referrer, permissions policy.
* Internal-only links in notifications (no open redirects).
* Integration credentials encrypted with AES-256-GCM (`src/lib/crypto.ts`), key from env.
* Secrets only in environment variables; `.env*` is git-ignored (except `.env.example`).
* Audit log is append-only, enforced by a database trigger.
* Money rows are protected by CHECK constraints; financial records use `RESTRICT`
  deletes so history can't be removed by cascade.

## Integrations (design)

Integration credentials live in `IntegrationCredential` (encrypted). Each provider
will get an adapter behind a small interface (e.g. `MessagingProvider.send()`,
`CalendarProvider.createEvent()`, `AIProvider.complete()`), so WhatsApp, email,
Google Calendar, Stripe/Paystack, ad platforms and AI vendors can be swapped without
touching business logic. Nothing paid is wired in yet.

## AI design (Phase 6)

The assistant will answer with **tool calls against the database** (e.g.
`getRevenue(period)`, `getLeaderboard(...)`), executed under the asking user's
permissions and scope. The model only phrases results; every number comes from a
query and is cited. Provider is chosen by config.
