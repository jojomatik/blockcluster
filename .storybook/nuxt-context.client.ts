import { getNuxtAppCtx } from "#app/nuxt";

export default defineNuxtPlugin({
  name: "storybook:nuxt-context",
  order: -100,
  setup(nuxtApp) {
    const runWithContext = nuxtApp.runWithContext;
    nuxtApp.runWithContext = (fn) => {
      // Storybook creates a Nuxt app per canvas, but Nuxt composables use the
      // default app context during plugin setup.
      getNuxtAppCtx("nuxt-app").set(nuxtApp, true);
      return runWithContext(fn);
    };
  },
});
