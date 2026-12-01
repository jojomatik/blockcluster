import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  createApp,
  createRouter,
  defineEventHandler,
  lazyEventHandler,
  toNodeListener,
} from "h3";
import { createHooks } from "hookable";
import {
  io as connect,
  type ManagerOptions,
  type Socket,
} from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../server/backend", async () => {
  const { Server } = await import("socket.io");
  return {
    io: new Server({ serveClient: false }),
    port: 0,
    version: "test",
    startBackend: vi.fn(),
    stopBackend: vi.fn(),
  };
});

describe("Socket.IO transport", () => {
  const app = createApp();
  const router = createRouter();
  const hooks = createHooks();
  const middlewareTransports: string[] = [];
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    app.use(
      defineEventHandler(async (event) => {
        await hooks.callHook("request", event);
      }),
    );
    app.use(lazyEventHandler(() => defineEventHandler(() => {})));
    app.use(router.handler);
    router.get("/health", () => "ok");
    vi.stubGlobal("defineNitroPlugin", (plugin: unknown) => plugin);
    const { default: plugin } = await import("../../../server/plugins/backend");
    const nitroApp: Partial<Parameters<typeof plugin>[0]> = {
      h3App: app,
      router,
      hooks,
    };
    await plugin(nitroApp as Parameters<typeof plugin>[0]);
    server = http.createServer(toNodeListener(app));
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await (await fetch(`${url}/health`)).text()).toBe("ok");

    const { io } = await import("../../../server/backend");
    io.engine.use((request, _response, next) => {
      middlewareTransports.push(
        new URL(request.url ?? "/", "http://localhost").searchParams.get(
          "transport",
        ) ?? "",
      );
      next();
    });
  });

  afterAll(async () => {
    await hooks.callHook("close");
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    vi.unstubAllGlobals();
  });

  function connectSocket(transports?: ManagerOptions["transports"]): Socket {
    return connect(url, { transports, reconnection: false, timeout: 3000 });
  }

  it("upgrades polling to WebSocket and delivers events", async () => {
    const socket = connectSocket();
    try {
      const upgraded = new Promise<string>((resolve, reject) => {
        socket.on("connect_error", reject);
        socket.io.engine.on("upgrade", (transport) => resolve(transport.name));
        socket.io.engine.on("upgradeError", reject);
      });
      expect(await upgraded).toBe("websocket");
      expect(middlewareTransports).toContain("polling");
      expect(middlewareTransports).toContain("websocket");
      const received = new Promise<string>((resolve) =>
        socket.once("test-event", resolve),
      );
      const { io } = await import("../../../server/backend");
      io.emit("test-event", "delivered");
      expect(await received).toBe("delivered");
    } finally {
      socket.disconnect();
    }
  });

  it("supports direct WebSocket connections and polling-only clients", async () => {
    for (const transport of ["websocket", "polling"]) {
      const socket = connectSocket([transport]);
      try {
        await new Promise<void>((resolve, reject) => {
          socket.on("connect", resolve);
          socket.on("connect_error", reject);
        });
        expect(socket.io.engine.transport.name).toBe(transport);
      } finally {
        socket.disconnect();
      }
    }
  });

  it("rejects invalid transports and preserves unrelated HTTP routes", async () => {
    expect(
      await fetch(`${url}/socket.io/?EIO=4&transport=invalid`),
    ).toHaveProperty("status", 400);
    expect(await (await fetch(`${url}/health`)).text()).toBe("ok");
  });
});
