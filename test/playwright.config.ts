import { defineConfig } from "@playwright/test";

export default defineConfig({
    testMatch: "*.e2e.ts",
    projects: [
        { name: "frontend", testDir: "./e2e", outputDir: "../dist/frontend-e2e", timeout: 120_000 },
        { name: "accessibility", testDir: "./accessibility", outputDir: "../dist/accessibility-e2e" },
        { name: "customization", testDir: "./customization/e2e", outputDir: "../dist/profile-e2e" },
    ],
    reporter: "list",
    workers: 1,
    retries: 0,
    timeout: 60_000,
    expect: { timeout: 12_000 },
});
