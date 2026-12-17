-- CreateTable
CREATE TABLE "CommissionClawback" (
    "id" TEXT NOT NULL,
    "commissionId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "recovered" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CommissionClawback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClawbackDeduction" (
    "id" TEXT NOT NULL,
    "clawbackId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClawbackDeduction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommissionClawback_commissionId_key" ON "CommissionClawback"("commissionId");

-- CreateIndex
CREATE INDEX "CommissionClawback_employeeId_currency_idx" ON "CommissionClawback"("employeeId", "currency");

-- CreateIndex
CREATE INDEX "ClawbackDeduction_clawbackId_idx" ON "ClawbackDeduction"("clawbackId");

-- CreateIndex
CREATE INDEX "ClawbackDeduction_paymentId_idx" ON "ClawbackDeduction"("paymentId");

-- AddForeignKey
ALTER TABLE "CommissionClawback" ADD CONSTRAINT "CommissionClawback_commissionId_fkey" FOREIGN KEY ("commissionId") REFERENCES "CommissionRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionClawback" ADD CONSTRAINT "CommissionClawback_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommissionClawback" ADD CONSTRAINT "CommissionClawback_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClawbackDeduction" ADD CONSTRAINT "ClawbackDeduction_clawbackId_fkey" FOREIGN KEY ("clawbackId") REFERENCES "CommissionClawback"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClawbackDeduction" ADD CONSTRAINT "ClawbackDeduction_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Clawback amounts are positive and never over-recovered.
ALTER TABLE "CommissionClawback" ADD CONSTRAINT "CommissionClawback_amounts" CHECK ("amount" > 0 AND "recovered" >= 0 AND "recovered" <= "amount");
ALTER TABLE "CommissionClawback" ADD CONSTRAINT "CommissionClawback_currency_iso" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "ClawbackDeduction" ADD CONSTRAINT "ClawbackDeduction_amount_positive" CHECK ("amount" > 0);
-- A payout fully offset by clawbacks is recorded as a zero outgoing payment (net settlement).
ALTER TABLE "Payment" DROP CONSTRAINT "Payment_amount_positive";
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_positive" CHECK ("amount" > 0 OR ("direction" = 'OUTGOING' AND "amount" = 0));
