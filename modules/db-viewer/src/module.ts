import {
  addServerHandler,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  extendPages,
  resolvePath,
  useLogger,
} from "@nuxt/kit";

export interface ModuleOptions {
  /** Whether the viewer is reachable. Can be overridden at runtime with `NUXT_PUBLIC_DB_VIEWER`. */
  enabled: boolean;
  /** The path of the viewer page. */
  route: string;
  /** The base path of the viewer's API routes. */
  apiBase: string;
  /**
   * Path to a file whose default export is a `DbViewerAdapter`, connecting the viewer to the host's database and
   * authorization. Aliases like `~~` are supported.
   */
  adapter: string;
  /** The database schemas to list tables from. Tables of schemas other than the first are named `schema.table`. */
  schemas: string[];
  /** Tables only admins can see: table names (of the first schema), `schema.table` or `schema.*`. */
  restrictedTables: string[];
  /** The selectable page sizes. */
  pageSizes: number[];
  /** The initial page size. */
  defaultItemsPerPage: number;
}

declare module "@nuxt/schema" {
  interface PublicRuntimeConfig {
    dbViewer: boolean;
    dbViewerOptions: Pick<
      ModuleOptions,
      "route" | "apiBase" | "pageSizes" | "defaultItemsPerPage"
    >;
  }
}

export default defineNuxtModule<ModuleOptions>({
  meta: { name: "db-viewer", configKey: "dbViewer" },
  defaults: {
    enabled: process.env.NODE_ENV !== "production",
    route: "/db",
    apiBase: "/api/db",
    adapter: "",
    schemas: ["public"],
    restrictedTables: [],
    pageSizes: [10, 25, 50, 100],
    defaultItemsPerPage: 25,
  },
  async setup(options, nuxt) {
    const logger = useLogger("db-viewer");
    if (!options.adapter) {
      logger.warn("No `adapter` configured, the database viewer is disabled.");
      return;
    }
    const resolver = createResolver(import.meta.url);
    const adapterPath = await resolvePath(options.adapter);
    const maxItemsPerPage = Math.max(...options.pageSizes);

    nuxt.options.runtimeConfig.public.dbViewer = options.enabled;
    nuxt.options.runtimeConfig.public.dbViewerOptions = {
      route: options.route,
      apiBase: options.apiBase,
      pageSizes: options.pageSizes,
      defaultItemsPerPage: options.defaultItemsPerPage,
    };
    nuxt.options.runtimeConfig.dbViewer = {
      schemas: options.schemas,
      restrictedTables: options.restrictedTables,
      maxItemsPerPage,
      defaultItemsPerPage: options.defaultItemsPerPage,
    };

    nuxt.hook("nitro:config", (config) => {
      config.alias ||= {};
      config.alias["#db-viewer-adapter"] = adapterPath;
    });
    addTypeTemplate(
      {
        filename: "types/db-viewer-adapter.d.ts",
        getContents: () => `declare module "#db-viewer-adapter" {
  const adapter: import(${JSON.stringify(resolver.resolve("./runtime/server/types"))}).DbViewerAdapter;
  export default adapter;
}
`,
      },
      { nitro: true, nuxt: true },
    );

    extendPages((pages) => {
      pages.push({
        name: "db-viewer",
        path: options.route,
        file: resolver.resolve("./runtime/pages/db-viewer.vue"),
      });
    });

    // The static routes are registered before the table parameter route.
    for (const name of ["tables", "impersonation"]) {
      addServerHandler({
        route: `${options.apiBase}/${name}`,
        method: "get",
        handler: resolver.resolve(`./runtime/server/api/${name}.get`),
      });
    }
    addServerHandler({
      route: `${options.apiBase}/:table`,
      method: "get",
      handler: resolver.resolve("./runtime/server/api/table.get"),
    });

    // `i18n:registerModule` is provided by @nuxtjs/i18n and is not part of Nuxt's own hook types.
    const hook = nuxt.hook.bind(nuxt) as unknown as (
      name: string,
      callback: (register: (config: unknown) => void) => void,
    ) => void;
    hook("i18n:registerModule", (register) => {
      register({
        langDir: resolver.resolve("./runtime/i18n"),
        locales: ["en", "de", "fr"].map((code) => ({
          code,
          file: `${code}.json`,
        })),
      });
    });
  },
});
