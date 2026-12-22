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

## Clients (Department 04)

All figures are for the selected period and limited to the viewer's data scope.

| Metric | Definition |
|---|---|
| Leads / qualified | Leads created in the period on the client's campaigns / those now at QUALIFIED or later |
| Appointments | Appointments scheduled in the period for those leads (completed and no-show shown separately) |
| Sales closed | Deals for the client closed in the period, excluding CANCELLED / REFUNDED |
| Close rate | Sales closed ÷ completed appointments |
| Sales value | Sum of `dealValue` of those deals (base currency) |
| Agency revenue | Sum of `agencyRevenue` of those deals: what the agency earns from the client |
| Payments received | INCOMING payments from the client in the period |
| Outstanding | Client's open invoices − payments against them (all time) |
| Top closer | Closer with the most sales for the client in the period |
| Per salesperson | Sales closed and value as closer; close rate = their sales ÷ their completed appointments; appointments set and sales set up as setter |

## Client fees and reply speed

| Metric | Definition |
|---|---|
| Monthly fee | Agreement's monthly fee × days in force ÷ days in the month, billed after the month ends |
| Meetings held | COMPLETED appointments scheduled in the month (agency timezone) on the client's campaigns, on days the agreement was in force |
| Answered within 5 min | API enquiries whose first logged call, email, WhatsApp, SMS or meeting came within 5 minutes ÷ API enquiries answered or waiting over 5 minutes. Counted around the clock |
| Typical first reply | Median wait of answered API enquiries |
