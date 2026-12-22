# Database

PostgreSQL, managed with Prisma migrations. Schema: `prisma/schema.prisma`.

## Change log

| Migration | Date | Change | Destructive? |
|---|---|---|---|
| `20261215060529_init` | 2026-12-15 | Initial schema: all entities below, indexes, CHECK constraints, append-only audit trigger | No (new database) |
| `20261215131916_client_owner_and_logo` | 2026-12-15 | Client owner name and picture columns | No (additive) |
| `20261216210736_exchange_rates` | 2026-12-16 | `ExchangeRate` table for manual FX rates (unique currency + date, CHECK rate > 0) | No (additive) |
| `20261217194822_commission_clawbacks` | 2026-12-17 | `CommissionClawback`, `ClawbackDeduction`; payment CHECK allows a zero OUTGOING payment | No (additive; one CHECK relaxed) |
| `20261217201500_automation_and_api_keys` | 2026-12-17 | `AutomationRule.key`, `AutomationLog.dedupeKey` (unique per rule), `ApiKey` | No (additive) |

Rule: every schema change goes through a migration, is listed here, and destructive
changes (dropping columns/tables, data rewrites) need founder approval first.

## Entities

| Area | Tables | Notes |
|---|---|---|
| Identity | `User`, `Session`, `Role`, `Permission`, `RolePermission` | Users have exactly one role. CLIENT users carry `clientId`. Sessions store only a token hash |
| Organisation | `Employee`, `Team` | Employee ↔ User 1:1 (optional). `managerId` self-relation; team has a manager |
| Clients | `Client`, `ClientContact`, `Contract` | `Client` holds the owner name and an optional picture (bytea, PNG/JPEG/WebP ≤ 1 MB by CHECK), served by `/api/clients/[id]/logo` with scope checks. |
| Campaigns | `Campaign`, `CampaignMember` | Many campaigns per client; employees assigned via `CampaignMember` |
| CRM | `Lead`, `LeadActivity`, `Appointment`, `Opportunity`, `Deal` | Pipeline status on `Lead`; `Opportunity` = closer's working record; `Deal` = the closed **sale** |
| Commissions | `CommissionAgreement`, `CommissionTier`, `CommissionRecord`, `CommissionClawback`, `ClawbackDeduction` | Agreements for clients (what they pay us) and employees (setter, closer, manager override, management). Types: percentage, fixed, tiered |
| Money | `Invoice`, `Payment`, `Expense`, `ExchangeRate` | Payment `direction`: INCOMING (client → agency) or OUTGOING (payouts). `ExchangeRate.rateToBase` = value of one unit in `BASE_CURRENCY` from `effectiveDate`; used only when reporting |
| Performance | `Target`, `PerformanceRecord`, `Task` | `PerformanceRecord` is a daily rollup cache; source of truth stays in activities/deals |
| System | `Notification`, `AutomationRule`, `AutomationLog`, `AuditLog`, `IntegrationCredential`, `ApiKey`, `Setting` | Built-in automations are matched by `AutomationRule.key`; `AutomationLog.dedupeKey` keeps a run from repeating. `ApiKey` stores only a SHA-256 hash of each key. See docs/AUTOMATION.md |

### Design decisions

* **"Deals" and "Sales" are one table (`Deal`).** A separate Sales table would duplicate
  the same facts. `Deal.status` (PENDING → CONFIRMED, or CANCELLED/REFUNDED) covers the lifecycle.
* **`Deal.clientId` / `campaignId` are snapshots** taken at close time, so financial
  history never shifts if a lead is moved between campaigns later. This is the only
  intentional redundancy.
* **Lead → client** is derived through `Lead.campaign.clientId` (no duplicate column).
* **Money** is `Decimal(14,2)` with an ISO-4217 `currency` on every monetary row.
  No floats anywhere in storage.
* **Deletes**: business and financial rows use `ON DELETE RESTRICT`; only pure child
  rows (contacts, tiers, join tables, sessions, notifications) cascade. Users and
  employees are disabled/terminated, not deleted.

### Constraints added by hand in the migration

* Non-negative money on deals, payments (> 0), expenses, invoices, commissions, lead values.
* `CommissionRecord_paid_requires_payment`: status PAID requires `paymentId` and `paidAt`.
* `CommissionAgreement_type_params`: PERCENTAGE needs a 0–100 rate; FIXED needs an amount.
* `CommissionAgreement_fees`: monthly and meeting fees are positive and only on client agreements.
* `Invoice_billing_pair`, `Invoice_one_live_per_month`: a fee invoice names its agreement and month; one non-void invoice per pair.
* `CommissionAgreement_party_owner`: client agreements need `clientId`; employee ones need `employeeId`.
* `Payment_direction_party`: incoming payments must name the client.
* `Target_single_scope`: a target belongs to at most one of employee / team / campaign.
* ISO currency format checks on deals, payments and commissions.
* `AuditLog` triggers reject UPDATE and DELETE.
* `LoginChallenge_attempts_nonneg`, `ErrorEvent_count_positive`.

### Security tables (Phase 7)

* `User.totpSecret` is AES-256-GCM encrypted; `recoveryCodes` holds SHA-256 hashes only.
* `LoginChallenge`: the short-lived second sign-in step (hashed token, attempts, expiry; cascades with the user).
* `ErrorEvent`: server errors grouped by fingerprint, with count and first / last seen.

### Key indexes

Leads by status, owner+status, campaign+status, follow-up date, normalised email
and phone (duplicate detection), created date. Deals by closed date and by
client / campaign / closer / setter + date. Appointments by date and by setter /
closer + date. Payments by direction + date. Audit log by entity, actor, action and date.
