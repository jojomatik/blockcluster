import { defineConfig } from "@playwright/test";
import type { ChromaticConfig } from "@chromatic-com/playwright";

export default defineConfig<ChromaticConfig>({
  testDir: ".",
  testMatch: "*.spec.ts",
  workers: 1,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:8081/",
    locale: "en-US",
    // Snapshots are taken explicitly at the relevant points of each test.
    disableAutoSnapshot: true,
    // These values come from the build or the running Minecraft server.
    ignoreSelectors: [
      ".v-footer a[href*='/tree/']",
      ".v-footer a[href*='/releases/tag/']",
      ".v-navigation-drawer .footer a[href*='/tree/']",
      ".v-navigation-drawer .footer a[href*='/releases/tag/']",
      // Ignore notice contents, but retain the card outlines and layout.
      ".notice-card > .v-card-title",
      ".notice-card > .v-card-subtitle",
      ".notice-card > .v-card-text",
      ".apexcharts-canvas",
      ".server .server-name",
      ".server .server-executable-name",
      ".server .console-text > .v-row:first-child",
    ],
  },
});
