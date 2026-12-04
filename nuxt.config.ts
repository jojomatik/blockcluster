import { getLocales } from "@jojomatik/nuxt-bundle";
import { fileURLToPath } from "node:url";
import vuetifyOptions from "./vuetify-options";

export default defineNuxtConfig({
  extends: ["@jojomatik/nuxt-bundle"],
  app: {
    head: {
      titleTemplate: "%s - blockcluster",
    },
  },
  faviconModule: {
    enabled: true,
  },
  i18n: {
    locales: getLocales(),
    defaultLocale: "en",
    strategy: "no_prefix",
    restructureDir: ".",
    langDir: "locales",
  },
  site: {
    url: process.env.NUXT_PUBLIC_SITE_URL ?? "https://blockcluster.org",
    description: "An in-browser manager for your minecraft servers.",
  },
  // SEO is not a goal of this project.
  seo: { automaticTwitterTags: false },
  $development: {
    // The skew protection service worker is only built for production.
    skewProtection: { enabled: false },
  },
  sitemap: {
    zeroPrerender: true,
  },
  vuetify: {
    vuetifyOptions,
    // Nuxt 4.6+ ships a built-in `useLayout` which collides with Vuetify's.
    moduleOptions: { prefixComposables: ["useLayout"] },
  },
  // The app uses static assets and doesn't need server-side image processing.
  image: { provider: "none" },
  ogImage: { enabled: false },
  licenseModule: {
    licenseOverrides: {
      "socket.io-client": (license) =>
        license === undefined ? "MIT" : license,
    },
    allowedLicenses: [
      "MIT",
      "Apache-2.0",
      "BSD-2-Clause",
      "BSD-3-Clause",
      "0BSD",
      "OFL-1.1",
      {
        "SEE LICENSE IN LICENSE.md": ["apexcharts", "vue3-apexcharts"],
      },
      "ISC",
    ],
  },
  modules: [
    "./modules/db-viewer/src/module",
    (_, nuxt) => {
      if (nuxt.options.buildId === "storybook") {
        nuxt.options.plugins.push({
          src: fileURLToPath(
            new URL("./.storybook/nuxt-context.client.ts", import.meta.url),
          ),
          mode: "client",
        });
      }
    },
  ],
  // Enabled in development; set NUXT_PUBLIC_DB_VIEWER=true to enable in production.
  dbViewer: {
    adapter: "~~/server/db/db_viewer_adapter",
    schemas: ["public", "auth"],
    restrictedTables: ["auth.*", "server_role"],
  },
  runtimeConfig: {
    public: {
      gitRef: process.env.GIT_REF ?? "",
      gitSha:
        process.env.GIT_SHA ??
        (process.env.NODE_ENV !== "production" ? "development" : ""),
    },
  },
});
