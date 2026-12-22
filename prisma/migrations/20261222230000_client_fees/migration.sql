-- Additive: monthly and per-meeting client fees, and the invoices that bill them.
ALTER TABLE "CommissionAgreement" ADD COLUMN "monthlyFee" DECIMAL(14,2),
ADD COLUMN "meetingFee" DECIMAL(14,2);

ALTER TABLE "Invoice" ADD COLUMN "agreementId" TEXT,
ADD COLUMN "billingMonth" DATE;

CREATE INDEX "Invoice_agreementId_billingMonth_idx" ON "Invoice"("agreementId", "billingMonth");

ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_agreementId_fkey" FOREIGN KEY ("agreementId") REFERENCES "CommissionAgreement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written checks
ALTER TABLE "CommissionAgreement" ADD CONSTRAINT "CommissionAgreement_fees" CHECK (
  ("monthlyFee" IS NULL OR "monthlyFee" > 0) AND ("meetingFee" IS NULL OR "meetingFee" > 0)
  AND ("party" = 'CLIENT' OR ("monthlyFee" IS NULL AND "meetingFee" IS NULL))
);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_billing_pair" CHECK (("agreementId" IS NULL) = ("billingMonth" IS NULL));
-- One live invoice per agreement and month; a voided one can be replaced.
CREATE UNIQUE INDEX "Invoice_one_live_per_month" ON "Invoice"("agreementId", "billingMonth") WHERE "status" <> 'VOID';
