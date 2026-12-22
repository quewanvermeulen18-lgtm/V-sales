import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { FinanceTabs } from "@/components/finance/finance-tabs";

export default async function FinanceLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const fin = user.permissions.has("finance.view");
  if (!fin && !user.permissions.has("commissions.view")) notFound();
  const tabs = [
    ...(fin ? [{ href: "/finance", label: "Overview" }] : []),
    { href: "/finance/commissions", label: "Commissions" },
    ...(fin
      ? [
          { href: "/finance/invoices", label: "Invoices" },
          { href: "/finance/billing", label: "Monthly fees" },
          { href: "/finance/expenses", label: "Expenses" },
          { href: "/finance/agreements", label: "Staff agreements" },
          { href: "/finance/rates", label: "Exchange rates" },
        ]
      : []),
  ];
  return (
    <div>
      <FinanceTabs tabs={tabs} />
      {children}
    </div>
  );
}
