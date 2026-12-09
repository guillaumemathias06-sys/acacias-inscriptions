import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    globalSetup: ["./tests/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/acacias_test",
      APP_URL: "http://localhost:3000",
      APP_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
      PAYMENT_PROVIDER: "simulation",
      EMAIL_PROVIDER: "outbox",
      HOLD_MINUTES: "35",
      CLUB_CONTACT_EMAIL: "club@example.invalid",
    },
  },
});
