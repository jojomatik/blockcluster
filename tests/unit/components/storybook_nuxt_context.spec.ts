import { createApp } from "vue";
import {
  applyPlugin,
  createNuxtApp,
  getNuxtAppCtx,
  useNuxtApp,
} from "#app/nuxt";
import { useRouter } from "#app/composables/router";
import { createMemoryHistory, createRouter } from "vue-router";
import storybookContext from "../../../.storybook/nuxt-context.client";

describe("Storybook Nuxt context", () => {
  it("uses the current canvas app when plugin setups are interleaved", async () => {
    const defaultContext = getNuxtAppCtx("nuxt-app");
    const previous = defaultContext.tryUse();
    const first = createNuxtApp({
      id: "storybook-first",
      vueApp: createApp({}),
    });
    const second = createNuxtApp({
      id: "storybook-second",
      vueApp: createApp({}),
    });
    try {
      await applyPlugin(first, storybookContext);
      await applyPlugin(second, storybookContext);

      const router = createRouter({
        history: createMemoryHistory(),
        routes: [],
      });
      first.provide("router", router);
      defaultContext.set(second, true);
      expect(
        first.runWithContext(() => useRouter().beforeEach(() => {})),
      ).toBeTypeOf("function");
      expect(second.runWithContext(() => useNuxtApp())).toBe(second);
      expect(first.runWithContext(() => useNuxtApp())).toBe(first);
    } finally {
      if (previous) defaultContext.set(previous, true);
      else defaultContext.unset();
      getNuxtAppCtx("storybook-first").unset();
      getNuxtAppCtx("storybook-second").unset();
    }
  });
});
