import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("./src", import.meta.url));
const stub = fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url));

// Database tests (tests/db) run only when TEST_DATABASE_URL points at a
// disposable database. They are skipped otherwise. Never point it at production.
const testDb = process.env.TEST_DATABASE_URL;

export default defineConfig({
  resolve: { alias: { "@": src, "server-only": stub } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    env: {
      AGENCY_TIMEZONE: "Africa/Johannesburg",
      BASE_CURRENCY: "USD",
      ...(testDb ? { DATABASE_URL: testDb } : {}),
    },
  },
});
