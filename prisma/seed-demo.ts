/**
 * DEMO DATA — for local development and testing only.
 *
 * Fills an EMPTY database with a fictional agency so every dashboard widget can
 * be exercised. All demo people use @demo.vsales.test emails and demo client
 * names start with "Demo". Refuses to run on a database that already contains
 * leads, and refuses when NODE_ENV=production unless ALLOW_DEMO_SEED=true (for a
 * hosted sandbox database only). Never run this against your real database.
 *
 * Run after `npm run db:seed`:  npm run db:seed:demo
 */
import { PrismaClient, type EmployeePosition, type LeadStatus, type RoleKey } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
const DEMO_PASSWORD = "DemoPassw0rd!2026";
const DAY = 86_400_000;

// Deterministic PRNG so demo data is reproducible.
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
const between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));

async function main() {
  // Production builds (e.g. a hosted sandbox) must opt in explicitly with ALLOW_DEMO_SEED=true.
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error("Refusing to seed demo data in production. Set ALLOW_DEMO_SEED=true only on a sandbox database.");
  }
  if ((await db.lead.count()) > 0) {
    if (process.argv.includes("--if-empty")) {
      console.log("Demo data skipped: database already has leads.");
      return;
    }
    throw new Error("Database already has leads. Demo seed only runs on an empty database.");
  }
  const founder = await db.user.findFirst({ where: { role: { key: "FOUNDER" } } });
  if (!founder) throw new Error("Run `npm run db:seed` first to create roles and the founder.");

  const roles = new Map((await db.role.findMany()).map((r) => [r.key, r.id]));
  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const now = Date.now();

  async function person(first: string, last: string, position: EmployeePosition, extra: { managerId?: string; teamId?: string; daysAgo?: number } = {}) {
    const email = `${first}.${last}@demo.vsales.test`.toLowerCase();
    const user = await db.user.create({
      data: { email, name: `${first} ${last}`, passwordHash: hash, roleId: roles.get(position as RoleKey)! },
    });
    return db.employee.create({
      data: {
        userId: user.id,
        firstName: first,
        lastName: last,
        email,
        phone: `+2782${between(1000000, 9999999)}`,
        position,
        status: "ACTIVE",
        startDate: new Date(now - (extra.daysAgo ?? 200) * DAY),
        country: pick(["ZA", "GB", "NL", "AE"]),
        managerId: extra.managerId,
        teamId: extra.teamId,
        createdAt: new Date(now - (extra.daysAgo ?? 200) * DAY),
      },
      include: { user: true },
    });
  }

  // ── People ──
  const admin = await person("Ava", "Admin", "ADMINISTRATOR", { daysAgo: 300 });
  const manager = await person("Marcus", "Reed", "SALES_MANAGER", { daysAgo: 280 });
  const team = await db.team.create({ data: { name: "Demo Alpha Team", managerId: manager.id } });
  await db.employee.update({ where: { id: manager.id }, data: { teamId: team.id } });
  const setters = [
    await person("Sipho", "Ndlovu", "APPOINTMENT_SETTER", { managerId: manager.id, teamId: team.id, daysAgo: 240 }),
    await person("Lena", "Visser", "APPOINTMENT_SETTER", { managerId: manager.id, teamId: team.id, daysAgo: 150 }),
    await person("Omar", "Haddad", "APPOINTMENT_SETTER", { managerId: manager.id, teamId: team.id, daysAgo: 12 }),
  ];
  const closers = [
    await person("Grace", "Mokoena", "SALES_CLOSER", { managerId: manager.id, teamId: team.id, daysAgo: 260 }),
    await person("James", "Carter", "SALES_CLOSER", { managerId: manager.id, teamId: team.id, daysAgo: 90 }),
  ];
  const ops = await person("Nadia", "Petersen", "OPERATIONS", { daysAgo: 220 });

  // ── Clients, contracts, agreements, campaigns ──
  const clientDefs = [
    { name: "Demo Apex Coaching", industry: "Coaching", rate: 20, owner: ["Lerato", "Dube"] },
    { name: "Demo Summit Solar", industry: "Renewable energy", rate: 12, owner: ["Pieter", "van Wyk"] },
    { name: "Demo Northwind SaaS", industry: "Software", rate: 15, owner: ["Hannah", "Cole"] },
  ];
  const clients = [];
  for (const [i, c] of clientDefs.entries()) {
    const created = new Date(now - (200 - i * 50) * DAY);
    const client = await db.client.create({
      data: {
        companyName: c.name,
        industry: c.industry,
        ownerFirstName: c.owner[0],
        ownerLastName: c.owner[1],
        email: `hello@${c.name.toLowerCase().replace(/[^a-z]/g, "")}.test`,
        country: pick(["ZA", "GB", "US"]),
        status: "ACTIVE",
        currency: "USD",
        accountManagerId: manager.id,
        createdAt: created,
        contacts: { create: { name: "Demo Contact", email: "contact@example.test", isPrimary: true } },
      },
    });
    const contract = await db.contract.create({
      data: { clientId: client.id, title: `${c.name} — Services Agreement`, status: "ACTIVE", startDate: created },
    });
    await db.commissionAgreement.create({
      data: {
        name: `${c.name} ${c.rate}% of sales`,
        party: "CLIENT",
        type: "PERCENTAGE",
        basis: "DEAL_VALUE",
        percentageRate: c.rate,
        clientId: client.id,
        contractId: contract.id,
        effectiveFrom: created,
      },
    });
    clients.push({ ...client, rate: c.rate });
  }

  const campaigns = [];
  for (const [i, cl] of clients.entries()) {
    for (const suffix of i === 0 ? ["Q4 High-Ticket", "Webinar Funnel"] : ["Outbound"]) {
      const camp = await db.campaign.create({
        data: {
          clientId: cl.id,
          name: `${suffix}`,
          objective: "Book qualified sales calls and close high-ticket offers",
          status: "ACTIVE",
          startDate: new Date(now - between(60, 180) * DAY),
          budget: between(2, 8) * 1000,
          targetLeads: 200,
          targetAppointments: 60,
          targetDeals: 15,
          members: { create: [...setters, ...closers].map((e) => ({ employeeId: e.id })) },
        },
      });
      campaigns.push({ ...camp, rate: cl.rate });
    }
  }

  // ── Employee commission agreements ──
  const setterAgreements = new Map<string, string>();
  const closerAgreements = new Map<string, string>();
  for (const s of setters) {
    const a = await db.commissionAgreement.create({
      data: { name: `${s.firstName} setter 10%`, party: "SETTER", type: "PERCENTAGE", basis: "AGENCY_REVENUE", percentageRate: 10, employeeId: s.id, effectiveFrom: s.startDate },
    });
    setterAgreements.set(s.id, a.id);
  }
  for (const c of closers) {
    const a = await db.commissionAgreement.create({
      data: { name: `${c.firstName} closer 25%`, party: "CLOSER", type: "PERCENTAGE", basis: "AGENCY_REVENUE", percentageRate: 25, employeeId: c.id, effectiveFrom: c.startDate },
    });
    closerAgreements.set(c.id, a.id);
  }

  // ── Leads with realistic progression ──
  const sources = ["LinkedIn", "Meta Ads", "Referral", "Cold email", "Webinar"] as const;
  const firstNames = ["Liam", "Emma", "Noah", "Olivia", "Ethan", "Zara", "Thabo", "Aisha", "Daniel", "Mia", "Kabelo", "Sofia", "Lucas", "Amara", "Ryan"];
  const lastNames = ["Smith", "Botha", "Khan", "Jansen", "Dlamini", "Brown", "Naidoo", "Müller", "Okafor", "Smit"];
  const ladder: LeadStatus[] = ["NEW", "CONTACTED", "QUALIFIED", "APPOINTMENT_BOOKED", "APPOINTMENT_ATTENDED", "NEGOTIATION", "WON"];
  let dealNo = 0;
  let invoiceNo = 1000;
  const payouts: { employeeId: string; recordIds: string[]; amount: number }[] = [];

  for (let i = 0; i < 160; i++) {
    const camp = pick(campaigns);
    const setter = pick(setters);
    const closer = pick(closers);
    const created = new Date(now - between(0, 170) * DAY - between(0, 86_000) * 1000);
    // How far down the funnel this lead gets.
    let reach = 0;
    while (reach < ladder.length - 1 && rnd() < [0.8, 0.55, 0.75, 0.7, 0.6, 0.55][reach]!) reach++;
    const lost = reach < ladder.length - 1 && reach > 0 && rnd() < 0.35;
    const status: LeadStatus = lost ? "LOST" : ladder[reach]!;
    const fn = pick(firstNames);
    const ln = pick(lastNames);
    const email = `${fn}.${ln}${i}@example.test`.toLowerCase();
    const value = between(3, 25) * 1000;

    const lead = await db.lead.create({
      data: {
        fullName: `${fn} ${ln}`,
        email,
        emailNormalized: email,
        phone: `+44 7700 ${between(100000, 999999)}`,
        company: rnd() < 0.7 ? `${ln} ${pick(["Holdings", "Consulting", "Group", "Ventures"])}` : null,
        source: pick(sources),
        status,
        estimatedValue: value,
        ownerId: reach >= 4 ? closer.id : setter.id,
        campaignId: camp.id,
        followUpAt: !["WON", "LOST"].includes(status) ? new Date(now + between(-3, 7) * DAY) : null,
        lostReason: lost ? pick(["Budget", "Timing", "Chose competitor", "No response"]) : null,
        createdAt: created,
        statusChangedAt: created,
      },
    });

    // Calls / activities by the setter
    const calls = between(1, 4);
    for (let c = 0; c < calls; c++) {
      await db.leadActivity.create({
        data: {
          leadId: lead.id,
          actorId: setter.userId,
          type: "CALL",
          outcome: pick(["connected", "no_answer", "voicemail", "connected"]),
          createdAt: new Date(Math.min(now, created.getTime() + (c + 1) * between(1, 3) * 3600_000)),
        },
      });
    }
    if (reach >= 2) {
      await db.leadActivity.create({
        data: {
          leadId: lead.id,
          actorId: setter.userId,
          type: "STATUS_CHANGE",
          metadata: { from: "CONTACTED", to: "QUALIFIED" },
          createdAt: new Date(Math.min(now, created.getTime() + DAY)),
        },
      });
    }

    if (reach >= 3) {
      const scheduledAt = new Date(created.getTime() + between(2, 6) * DAY);
      const future = scheduledAt.getTime() > now;
      const attended = reach >= 4;
      await db.appointment.create({
        data: {
          leadId: lead.id,
          setterId: setter.id,
          closerId: closer.id,
          scheduledAt,
          status: future ? "SCHEDULED" : attended ? "COMPLETED" : pick(["NO_SHOW", "CANCELLED", "NO_SHOW"] as const),
          createdAt: new Date(Math.min(now, created.getTime() + DAY + 3600_000)),
        },
      });
    }

    if (reach >= 4) {
      const opp = await db.opportunity.create({
        data: {
          leadId: lead.id,
          closerId: closer.id,
          stage: status === "WON" ? "WON" : status === "LOST" ? "LOST" : reach >= 5 ? "NEGOTIATION" : "OPEN",
          value,
          probability: status === "WON" ? 100 : between(20, 70),
        },
      });
      if (status === "WON") {
        const closedAt = new Date(Math.min(now - 3600_000, created.getTime() + between(5, 14) * DAY));
        const agencyRevenue = Math.round((value * camp.rate) / 100);
        const deal = await db.deal.create({
          data: {
            opportunityId: opp.id,
            clientId: camp.clientId,
            campaignId: camp.id,
            setterId: setter.id,
            closerId: closer.id,
            title: `Demo deal #${++dealNo} — ${fn} ${ln}`,
            dealValue: value,
            agencyRevenue,
            status: "CONFIRMED",
            closedAt,
          },
        });

        // Invoice the client; older ones are paid.
        const age = (now - closedAt.getTime()) / DAY;
        const paid = age > 14;
        const invoice = await db.invoice.create({
          data: {
            number: `DEMO-${++invoiceNo}`,
            clientId: camp.clientId,
            dealId: deal.id,
            amount: agencyRevenue,
            status: paid ? "PAID" : age > 7 ? "OVERDUE" : "SENT",
            issuedAt: closedAt,
            dueAt: new Date(closedAt.getTime() + 7 * DAY),
          },
        });
        if (paid) {
          await db.payment.create({
            data: {
              direction: "INCOMING",
              amount: agencyRevenue,
              method: "Bank transfer",
              reference: `DEMO-PAY-${invoiceNo}`,
              paidAt: new Date(closedAt.getTime() + between(3, 12) * DAY),
              clientId: camp.clientId,
              invoiceId: invoice.id,
              recordedById: founder.id,
            },
          });
        }

        // Commissions: setter 10% + closer 25% of agency revenue.
        const status = paid ? (age > 45 ? "PAID" : "PAYABLE") : age > 5 ? "VERIFIED" : "PENDING";
        for (const [emp, party, pct, agreements] of [
          [setter, "SETTER", 10, setterAgreements],
          [closer, "CLOSER", 25, closerAgreements],
        ] as const) {
          const amount = Math.round(agencyRevenue * pct) / 100;
          const rec = await db.commissionRecord.create({
            data: {
              dealId: deal.id,
              employeeId: emp.id,
              agreementId: agreements.get(emp.id)!,
              party,
              basisAmount: agencyRevenue,
              amount,
              status: status === "PAID" ? "PAYABLE" : status, // PAID is set after the payout payment exists
              verifiedById: status !== "PENDING" ? ops.userId : null,
              verifiedAt: status !== "PENDING" ? new Date(closedAt.getTime() + 2 * DAY) : null,
              approvedById: status === "PAYABLE" || status === "PAID" ? founder.id : null,
              approvedAt: status === "PAYABLE" || status === "PAID" ? new Date(closedAt.getTime() + 4 * DAY) : null,
            },
          });
          if (status === "PAID") {
            let p = payouts.find((x) => x.employeeId === emp.id);
            if (!p) payouts.push((p = { employeeId: emp.id, recordIds: [], amount: 0 }));
            p.recordIds.push(rec.id);
            p.amount += amount;
          }
        }
      }
    }
  }

  // Commission payout runs: one OUTGOING payment per employee, then mark linked records PAID.
  for (const p of payouts) {
    const paidAt = new Date(now - 20 * DAY);
    await db.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: { direction: "OUTGOING", amount: Math.round(p.amount * 100) / 100, method: "Bank transfer", reference: `DEMO-PAYOUT-${p.employeeId.slice(-6)}`, paidAt, employeeId: p.employeeId, recordedById: founder.id },
      });
      await tx.commissionRecord.updateMany({ where: { id: { in: p.recordIds } }, data: { status: "PAID", paymentId: payment.id, paidAt } });
    });
  }

  // ── Expenses (6 months) ──
  for (let m = 0; m < 6; m++) {
    const d = new Date(now - m * 30 * DAY - 2 * DAY);
    await db.expense.createMany({
      data: [
        { category: "SOFTWARE", description: "CRM, dialer & calendar tools", amount: between(300, 600), incurredAt: d, recordedById: founder.id },
        { category: "ADVERTISING", description: "Lead-gen ads", amount: between(800, 2200), incurredAt: d, campaignId: pick(campaigns).id, recordedById: founder.id },
        { category: "CONTRACTORS", description: "Contractors & admin", amount: between(500, 1500), incurredAt: d, recordedById: founder.id },
      ],
    });
  }

  // ── Targets for this month ──
  const zNow = new Date();
  const monthStart = new Date(Date.UTC(zNow.getUTCFullYear(), zNow.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(zNow.getUTCFullYear(), zNow.getUTCMonth() + 1, 0));
  for (const c of closers) {
    await db.target.create({ data: { metric: "REVENUE", period: "MONTHLY", periodStart: monthStart, periodEnd: monthEnd, targetValue: 60000, employeeId: c.id } });
  }
  for (const s of setters) {
    await db.target.create({ data: { metric: "APPOINTMENTS_BOOKED", period: "MONTHLY", periodStart: monthStart, periodEnd: monthEnd, targetValue: 12, employeeId: s.id } });
    await db.target.create({ data: { metric: "CALLS_MADE", period: "MONTHLY", periodStart: monthStart, periodEnd: monthEnd, targetValue: 60, employeeId: s.id } });
  }
  await db.target.create({ data: { metric: "DEALS_CLOSED", period: "MONTHLY", periodStart: monthStart, periodEnd: monthEnd, targetValue: 10, teamId: team.id } });
  await db.target.create({ data: { metric: "REVENUE", period: "MONTHLY", periodStart: monthStart, periodEnd: monthEnd, targetValue: 150000 } });

  // ── Tasks & notifications ──
  const taskTitles = ["Call back warm leads from webinar", "Prepare Apex Coaching weekly report", "Clean duplicate leads in Outbound", "Confirm tomorrow's appointments", "Review lost-deal reasons", "Onboard Omar on scripts"];
  for (const [i, title] of taskTitles.entries()) {
    await db.task.create({
      data: {
        title,
        priority: pick(["LOW", "MEDIUM", "HIGH", "URGENT"] as const),
        dueAt: new Date(now + (i - 2) * DAY),
        assigneeId: pick([...setters, ...closers, manager]).id,
        createdById: founder.id,
      },
    });
  }
  await db.notification.createMany({
    data: [
      { userId: founder.id, severity: "WARNING", title: "3 appointments marked no-show this week", body: "Review setter confirmations.", link: "/crm", createdAt: new Date(now - 2 * 3600_000) },
      { userId: founder.id, severity: "CRITICAL", title: "Invoice overdue: Demo Summit Solar", body: "Outstanding for more than 7 days.", link: "/finance", createdAt: new Date(now - 5 * 3600_000) },
      { userId: founder.id, severity: "SUCCESS", title: "Monthly payout run completed", createdAt: new Date(now - 20 * DAY) },
    ],
  });

  // ── Client portal login ──
  await db.user.create({
    data: { email: "client@demo.vsales.test", name: "Demo Client User", passwordHash: hash, roleId: roles.get("CLIENT")!, clientId: clients[0]!.id },
  });

  console.log(`Demo data created. Demo logins use password: ${DEMO_PASSWORD}`);
  console.log(`  admin:   ${admin.email}\n  manager: ${manager.email}\n  setter:  ${setters[0]!.email}\n  closer:  ${closers[0]!.email}\n  ops:     ${ops.email}\n  client:  client@demo.vsales.test`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
