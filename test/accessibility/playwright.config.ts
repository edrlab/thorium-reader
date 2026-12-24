import { defineConfig } from "@playwright/test";

export default defineConfig({
    testDir: ".",
    testMatch: "*.e2e.ts",
    outputDir: "../../dist/accessibility-e2e",
    reporter: "list",
    workers: 1,
    timeout: 60_000,
    expect: { timeout: 12_000 },
});
