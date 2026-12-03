# db-viewer

A read-only database table viewer as a local Nuxt module. It adds a page and three API routes and is wired to the
host application through an adapter.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["./modules/db-viewer/src/module"],
  dbViewer: {
    adapter: "~~/server/db/db_viewer_adapter",
    schemas: ["public", "auth"],
    restrictedTables: ["auth.*"],
  },
});
```

## Options

| Option                | Default                     | Description                                                                                |
| --------------------- | --------------------------- | ------------------------------------------------------------------------------------------ |
| `adapter`             | – (required)                | File whose default export is a `DbViewerAdapter`.                                          |
| `enabled`             | `NODE_ENV !== "production"` | Override at runtime with `NUXT_PUBLIC_DB_VIEWER`. Disabled routes return 404.              |
| `route`               | `/db`                       | Path of the page.                                                                          |
| `apiBase`             | `/api/db`                   | Base of `GET {apiBase}/tables`, `/impersonation` and `/:table`.                            |
| `schemas`             | `["public"]`                | Schemas to list tables from. Tables of the first are named `table`, others `schema.table`. |
| `restrictedTables`    | `[]`                        | Tables only admins see: `table` (first schema), `schema.table` or `schema.*`.              |
| `pageSizes`           | `[10, 25, 50, 100]`         | Selectable page sizes; the largest is the API's maximum.                                   |
| `defaultItemsPerPage` | `25`                        | Initial page size.                                                                         |

## Adapter

See `src/runtime/server/types.ts`: `getClient()` returns the database client, `authorize(event)` resolves the user
(`{ id, isAdmin }`), and the optional `impersonate(tx, userId)` and `listImpersonationUsers(event)` enable admins to
view rows as another user. Table names `tables` and `impersonation` are reserved by the routes.

When impersonation is available, non-admins only see tables for which their effective database role has schema USAGE
and SELECT privileges, in addition to the configured restrictions. Row-level security still filters the rows; tables
with no visible rows remain listed. Admins see all configured tables, including while impersonating; a read denied by
database privileges returns HTTP 403. Without an impersonation hook, the viewer uses the adapter's database identity.
When only column-level SELECT grants are available, choose a sort column for deterministic pagination; the default
`ctid` ordering requires table-level SELECT.

## Translations

The module registers its `db_viewer.*` messages (en, de, fr) with `@nuxtjs/i18n`. The navigation entry is up to the host.
