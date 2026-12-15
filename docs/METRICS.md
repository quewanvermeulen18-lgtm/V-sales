# Metric definitions

All metrics are computed live from database rows, filtered by the viewer's data
scope, in the agency timezone (`AGENCY_TIMEZONE`, default Africa/Johannesburg).
Weeks start on Monday. A ratio with a zero denominator shows "—", never 0%.

## Money and currency

Totals are reported in `BASE_CURRENCY`. Amounts in other currencies are **not
converted** (no FX source yet); they are listed separately under the card as
"not converted". FX conversion is planned for Phase 4.

| Metric | Definition |
|---|---|
| Total revenue | Sum of `Payment` (INCOMING) of all time — cash actually received |
| Monthly / weekly revenue | Same, `paidAt` in the current calendar month / week |
| Expenses | Sum of `Expense.amount` with `incurredAt` in the period |
| Commission payouts | OUTGOING payments in the period linked to commission records |
| Net profit | Revenue − Expenses − Commission payouts (period) |
| Outstanding client payments | Open invoices (SENT, PARTIALLY_PAID, OVERDUE) − incoming payments against them |
| Expected commissions | Commission records PENDING + VERIFIED |
| Approved commissions | APPROVED |
| Outstanding commissions | PAYABLE |
| Paid commissions | PAID (always linked to a payment — enforced in the DB) |

## Sales

| Metric | Definition |
|---|---|
| Total leads | All leads in scope |
| New leads | Leads created in the period |
| Qualified leads | Leads created in the period now at QUALIFIED or later (excluding LOST) |
| Appointments booked | Appointments created in the period |
| Appointments completed | Appointments scheduled in the period with status COMPLETED |
| Deals closed | Deals with `closedAt` in the period, excluding CANCELLED / REFUNDED |
| Total sales value | Sum of `dealValue` of those deals |
| Contact rate | Leads created in period that reached CONTACTED or beyond ÷ new leads |
| Qualification rate | Qualified ÷ contacted (same cohort) |
| Show rate | Completed ÷ (completed + no-show), by scheduled date |
| Close rate | Deals closed ÷ completed appointments |
| Lead → won | Leads created in period now WON ÷ new leads |

## Employees

| Metric | Definition |
|---|---|
| Top closers | Deals in period grouped by closer, ranked by sales value |
| Top setters | Deals in period grouped by setter, ranked by count |
| Activities / calls | `LeadActivity` rows by the employee's user in the period (type CALL for calls) |
| Target actuals | REVENUE: deal value; DEALS_CLOSED; APPOINTMENTS_BOOKED (as setter); APPOINTMENTS_ATTENDED; CALLS_MADE; QUALIFIED_LEADS (status-change activities to QUALIFIED). Others show "—" until tracked |
