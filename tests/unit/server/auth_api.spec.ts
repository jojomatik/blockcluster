import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import {
  createApp,
  createRouter,
  defineEventHandler,
  toNodeListener,
} from "h3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  servers: [{ name: "survival" }, { name: "creative" }] as Array<{
    name: string;
  }>,
  updateSocketAccess: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("nitropack/runtime", () => ({
  useRuntimeConfig: () => ({
    public: { dbViewer: true },
    dbViewer: {
      schemas: ["public", "auth"],
      restrictedTables: ["auth.*", "server_roles"],
      maxItemsPerPage: 100,
      defaultItemsPerPage: 25,
    },
  }),
}));
vi.mock("../../../server/backend", () => ({
  servers: mocks.servers,
  updateSocketAccess: mocks.updateSocketAccess,
}));

let baseUrl: string;
let httpServer: http.Server;
let basePath: string;

async function request(
  method: string,
  url: string,
  options: {
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
) {
  const response = await fetch(baseUrl + url, {
    method,
    headers: {
      ...(options.body === undefined
        ? {}
        : { "content-type": "application/json" }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const setCookie = response.headers.get("set-cookie");
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : undefined,
    cookie: setCookie?.split(";")[0],
    setCookie,
  };
}

beforeAll(async () => {
  basePath = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-api-"));
  const { initializeConfigStore } =
    await import("../../../server/db/config_store");
  await initializeConfigStore(basePath);

  const [
    middleware,
    status,
    setup,
    login,
    logout,
    me,
    usersGet,
    usersPost,
    userPatch,
    userDelete,
    serverRolesPut,
    api,
    dbTables,
    dbTable,
    messages,
  ] = await Promise.all([
    import("../../../server/middleware/auth"),
    import("../../../server/api/auth/status.get"),
    import("../../../server/api/auth/setup.post"),
    import("../../../server/api/auth/login.post"),
    import("../../../server/api/auth/logout.post"),
    import("../../../server/api/auth/me.get"),
    import("../../../server/api/users/index.get"),
    import("../../../server/api/users/index.post"),
    import("../../../server/api/users/[id].patch"),
    import("../../../server/api/users/[id].delete"),
    import("../../../server/api/users/[id]/server-roles.put"),
    import("../../../server/utils/api"),
    import("../../../modules/db-viewer/src/runtime/server/api/tables.get"),
    import("../../../modules/db-viewer/src/runtime/server/api/table.get"),
    import("../../../server/api/servers/[name]/messages.get"),
  ]);
  const app = createApp();
  app.use(middleware.default);
  const router = createRouter();
  router.get(
    "/api/version",
    defineEventHandler(() => ({ version: "x" })),
  );
  router.get("/api/auth/status", status.default);
  router.post("/api/auth/setup", setup.default);
  router.post("/api/auth/login", login.default);
  router.post("/api/auth/logout", logout.default);
  router.get("/api/auth/me", me.default);
  router.get("/api/users", usersGet.default);
  router.post("/api/users", usersPost.default);
  router.patch("/api/users/:id", userPatch.default);
  router.delete("/api/users/:id", userDelete.default);
  router.put("/api/users/:id/server-roles", serverRolesPut.default);
  router.get("/api/servers/:name/messages", messages.default);
  for (const role of ["viewer", "operator", "manager"] as const)
    router.get(
      `/api/servers/:name/${role}`,
      defineEventHandler(async (event) => {
        const server = await api.findServerWithRole(event, role);
        return { name: server.name };
      }),
    );
  router.get("/api/db/tables", dbTables.default);
  router.get("/api/db/:table", dbTable.default);
  router.get(
    "/api/other",
    defineEventHandler(() => ({ secret: true })),
  );
  app.use(router);
  httpServer = http.createServer(toNodeListener(app));
  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve),
  );
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  httpServer.closeAllConnections();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  const { closeConfigStore } = await import("../../../server/db/config_store");
  await closeConfigStore();
  fs.rmSync(basePath, { recursive: true, force: true });
});

describe("authentication flow", () => {
  let adminCookie: string;
  let userCookie: string;
  let userId: string;
  let adminId: string;

  it("locks everything except setup while no user exists", async () => {
    expect((await request("GET", "/api/version")).status).toBe(200);
    const status = await request("GET", "/api/auth/status");
    expect(status.body).toEqual({ setupRequired: true, user: null });
    const locked = await request("GET", "/api/other");
    expect(locked.status).toBe(401);
    expect(locked.body?.statusMessage).toBe("Setup required");
    expect(
      (
        await request("POST", "/api/auth/login", {
          body: { username: "a", password: "b" },
        })
      ).status,
    ).toBe(401);
  });

  it("validates and completes the one-time setup", async () => {
    expect(
      (
        await request("POST", "/api/auth/setup", {
          body: { username: "admin", password: "short" },
        })
      ).status,
    ).toBe(400);
    const setup = await request("POST", "/api/auth/setup", {
      body: { username: "admin", password: "admin-password" },
    });
    expect(setup.status).toBe(200);
    expect(setup.setCookie).toMatch(/HttpOnly/i);
    expect(setup.setCookie).toMatch(/SameSite=Lax/i);
    expect(setup.setCookie).not.toMatch(/Secure/i);
    adminCookie = setup.cookie!;
    adminId = setup.body!.id as string;
    expect(
      (
        await request("POST", "/api/auth/setup", {
          body: { username: "other", password: "other-password" },
        })
      ).status,
    ).toBe(409);
  });

  it("denies unauthenticated requests by default", async () => {
    const denied = await request("GET", "/api/other");
    expect(denied.status).toBe(401);
    expect(denied.body?.statusMessage).toBe("Authentication required");
    expect(
      (await request("GET", "/api/other", { cookie: adminCookie })).status,
    ).toBe(200);
    expect(
      (
        await request("GET", "/api/other", {
          cookie: "blockcluster_session=bad",
        })
      ).status,
    ).toBe(401);
  });

  it("marks cookies secure behind an HTTPS proxy", async () => {
    const login = await request("POST", "/api/auth/login", {
      body: { username: "admin", password: "admin-password" },
      headers: { "x-forwarded-proto": "https" },
    });
    expect(login.setCookie).toMatch(/Secure/i);
  });

  it("rejects cross-origin state changing requests", async () => {
    const response = await request("POST", "/api/users", {
      cookie: adminCookie,
      headers: { origin: "https://evil.example" },
      body: { username: "evil", password: "evil-password" },
    });
    expect(response.status).toBe(403);
  });

  it("logs in with generic errors for wrong credentials", async () => {
    const wrongPassword = await request("POST", "/api/auth/login", {
      body: { username: "admin", password: "wrong-password" },
    });
    const unknownUser = await request("POST", "/api/auth/login", {
      body: { username: "nobody", password: "wrong-password" },
    });
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.body?.statusMessage).toBe(
      unknownUser.body?.statusMessage,
    );
  });

  it("manages users as admin and applies server roles", async () => {
    const created = await request("POST", "/api/users", {
      cookie: adminCookie,
      body: { username: "alice", password: "alice-password" },
    });
    expect(created.status).toBe(201);
    userId = created.body!.id as string;
    expect(
      (
        await request("POST", "/api/users", {
          cookie: adminCookie,
          body: { username: "ALICE", password: "alice-password" },
        })
      ).status,
    ).toBe(409);

    const login = await request("POST", "/api/auth/login", {
      body: { username: "alice", password: "alice-password" },
    });
    userCookie = login.cookie!;

    expect(
      (await request("GET", "/api/users", { cookie: userCookie })).status,
    ).toBe(403);
    expect(
      (
        await request("POST", "/api/users", {
          cookie: userCookie,
          body: { username: "x", password: "x-password" },
        })
      ).status,
    ).toBe(403);
    const list = await request("GET", "/api/users", { cookie: adminCookie });
    expect(list.body as unknown[]).toHaveLength(2);

    // A user can see nothing by default.
    for (const role of ["viewer", "operator", "manager"])
      expect(
        (
          await request("GET", `/api/servers/survival/${role}`, {
            cookie: userCookie,
          })
        ).status,
      ).toBe(404);

    expect(
      (
        await request("PUT", `/api/users/${userId}/server-roles`, {
          cookie: adminCookie,
          body: { roles: { survival: "operator" } },
        })
      ).status,
    ).toBe(204);
    expect(mocks.updateSocketAccess).toHaveBeenCalled();
    expect(
      (
        await request("PUT", `/api/users/${userId}/server-roles`, {
          cookie: adminCookie,
          body: { roles: { missing: "viewer" } },
        })
      ).status,
    ).toBe(400);

    const expectStatus = async (url: string, status: number) =>
      expect((await request("GET", url, { cookie: userCookie })).status).toBe(
        status,
      );
    await expectStatus("/api/servers/survival/viewer", 200);
    await expectStatus("/api/servers/survival/operator", 200);
    await expectStatus("/api/servers/survival/manager", 403);
    await expectStatus("/api/servers/creative/viewer", 404);
    await expectStatus("/api/servers/unknown/viewer", 404);
    expect(
      (
        await request("PUT", `/api/users/${userId}/server-roles`, {
          cookie: adminCookie,
          body: { roles: { survival: "viewer" } },
        })
      ).status,
    ).toBe(204);
    const { queueConsoleMessages } =
      await import("../../../server/db/console_store");
    const { default: Message } = await import("#shared/components/message");
    queueConsoleMessages("survival", [
      new Message(undefined, "persisted line"),
    ]);
    expect(
      await request("GET", "/api/servers/survival/messages", {
        cookie: userCookie,
      }),
    ).toMatchObject({ status: 200, body: [{ _text: "persisted line" }] });
    await expectStatus("/api/servers/creative/messages", 404);
    expect(
      (
        await request("GET", "/api/servers/creative/manager", {
          cookie: adminCookie,
        })
      ).status,
    ).toBe(200);
  });

  it("protects admins from locking themselves out", async () => {
    expect(
      (
        await request("PATCH", `/api/users/${adminId}`, {
          cookie: adminCookie,
          body: { role: "user" },
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request("DELETE", `/api/users/${adminId}`, {
          cookie: adminCookie,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await request("PATCH", `/api/users/${userId}`, {
          cookie: userCookie,
          body: { role: "admin" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("PATCH", "/api/users/missing", {
          cookie: adminCookie,
          body: { role: "admin" },
        })
      ).status,
    ).toBe(404);
  });

  it("lets any logged-in user use the database viewer", async () => {
    const url = "/api/db/tables";
    expect((await request("GET", url)).status).toBe(401);
    expect((await request("GET", url, { cookie: userCookie })).status).toBe(
      200,
    );
    expect((await request("GET", url, { cookie: adminCookie })).status).toBe(
      200,
    );
  });

  it("hides restricted tables from non-admins", async () => {
    const tables = async (cookie: string) =>
      (await request("GET", "/api/db/tables", { cookie }))
        .body as unknown as string[];
    expect(await tables(adminCookie)).toContain("auth.users");
    expect(await tables(adminCookie)).toContain("auth.sessions");
    expect(await tables(adminCookie)).toContain("server_roles");
    expect(await tables(userCookie)).not.toContain("auth.users");
    expect(await tables(userCookie)).not.toContain("auth.sessions");
    expect(await tables(userCookie)).not.toContain("server_roles");
    expect(await tables(userCookie)).toContain("server_configs");
    expect(
      (await request("GET", "/api/db/auth.users", { cookie: userCookie }))
        .status,
    ).toBe(404);
    expect(
      (await request("GET", "/api/db/auth.users", { cookie: adminCookie }))
        .status,
    ).toBe(200);
    expect(
      (await request("GET", "/api/db/auth.sessions", { cookie: userCookie }))
        .status,
    ).toBe(404);
  });

  it("filters tables without SELECT access and rejects direct reads", async () => {
    const tables = async (cookie: string) =>
      (await request("GET", "/api/db/tables", { cookie }))
        .body as unknown as string[];
    expect(await tables(adminCookie)).toContain("legacy_config_cleanup");
    expect(await tables(userCookie)).not.toContain("legacy_config_cleanup");
    expect(await tables(userCookie)).not.toContain(
      "legacy_config_import_state",
    );
    expect(
      (
        await request("GET", "/api/db/legacy_config_cleanup", {
          cookie: userCookie,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request("GET", "/api/db/legacy_config_cleanup", {
          cookie: adminCookie,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          "GET",
          `/api/db/legacy_config_cleanup?impersonate=${userId}`,
          { cookie: adminCookie },
        )
      ).status,
    ).toBe(403);
    expect(
      (await request("GET", "/api/db/does_not_exist", { cookie: userCookie }))
        .status,
    ).toBe(404);
  });

  it("resets passwords, invalidating the old sessions", async () => {
    expect(
      (
        await request("PATCH", `/api/users/${userId}`, {
          cookie: adminCookie,
          body: { password: "new-alice-password" },
        })
      ).status,
    ).toBe(204);
    expect(
      (await request("GET", "/api/auth/me", { cookie: userCookie })).status,
    ).toBe(401);
    const login = await request("POST", "/api/auth/login", {
      body: { username: "alice", password: "new-alice-password" },
    });
    expect(login.status).toBe(200);
    userCookie = login.cookie!;
  });

  it("logs out and deletes users", async () => {
    expect(
      (await request("POST", "/api/auth/logout", { cookie: userCookie }))
        .status,
    ).toBe(204);
    expect(
      (await request("GET", "/api/auth/me", { cookie: userCookie })).status,
    ).toBe(401);
    expect(
      (await request("DELETE", `/api/users/${userId}`, { cookie: adminCookie }))
        .status,
    ).toBe(204);
    expect(
      (await request("DELETE", `/api/users/${userId}`, { cookie: adminCookie }))
        .status,
    ).toBe(404);
  });

  it("rate limits repeated failed logins", async () => {
    let last = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      last = (
        await request("POST", "/api/auth/login", {
          body: { username: "victim", password: "wrong-password" },
        })
      ).status;
    }
    expect(last).toBe(429);
  });
});
