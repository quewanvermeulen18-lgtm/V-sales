-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "logo" BYTEA,
ADD COLUMN     "logoMimeType" TEXT,
ADD COLUMN     "logoUpdatedAt" TIMESTAMPTZ(6),
ADD COLUMN     "ownerFirstName" TEXT,
ADD COLUMN     "ownerLastName" TEXT;

-- Only raster images we can safely serve (no SVG), at most 1 MB, always with their type.
ALTER TABLE "Client" ADD CONSTRAINT "Client_logo_valid" CHECK (
  ("logo" IS NULL AND "logoMimeType" IS NULL) OR
  ("logo" IS NOT NULL AND "logoMimeType" IN ('image/png', 'image/jpeg', 'image/webp') AND octet_length("logo") <= 1048576)
);
