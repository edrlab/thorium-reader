import { defineConfig } from "@playwright/test";

export default defineConfig({
    testDir: ".",
    testMatch: "*.e2e.ts",
    outputDir: "../../dist/accessibility-e2e",
    reporter: [["list"], ["json", { outputFile: "../../dist/a11y-report.json" }]],
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    use: { trace: "retain-on-failure", screenshot: "only-on-failure" },
    workers: 1,
    timeout: 60_000,
    expect: { timeout: 12_000 },
});
