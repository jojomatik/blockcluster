import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  createApp,
  createRouter,
  defineEventHandler,
  lazyEventHandler,
  toNodeListener,
} from "h3";
import nodeAdapter from "crossws/adapters/node";
import { createHooks } from "hookable";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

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
  let server: http.Server;
  let url: string;
  let originalOtherHooks: unknown;

  beforeAll(async () => {
    // A lazy middleware reproduces Nitro's WebSocket route resolution order.
    app.use(lazyEventHandler(() => defineEventHandler(() => {})));
    app.use(router.handler);
    originalOtherHooks = await app.websocket.resolve?.({
      url: "http://localhost/other",
    } as Request);
    vi.stubGlobal("defineNitroPlugin", (plugin: unknown) => plugin);
    const { default: plugin } = await import("../../../server/plugins/backend");
    const nitroApp: Partial<Parameters<typeof plugin>[0]> = {
      h3App: app,
      router,
      hooks,
    };
    await plugin(nitroApp as Parameters<typeof plugin>[0]);
    server = http.createServer(toNodeListener(app));
    server.on("upgrade", nodeAdapter(app.websocket).handleUpgrade);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await hooks.callHook("close");
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    vi.unstubAllGlobals();
  });

  function connectSocket(transports?: string[]): Socket {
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

  it("rejects invalid upgrade requests and preserves other route resolution", async () => {
    expect(
      await app.websocket.resolve?.({
        url: "http://localhost/other",
      } as Request),
    ).toEqual(originalOtherHooks);
    for (const query of [
      "EIO=4&transport=invalid",
      "EIO=4&transport=websocket&sid=unknown",
      "EIO=3&transport=websocket",
    ]) {
      const socket = new WebSocket(
        `${url.replace("http:", "ws:")}/socket.io/?${query}`,
      );
      const code = await new Promise<number>((resolve, reject) => {
        socket.on("close", resolve);
        socket.on("error", reject);
      });
      expect(code).toBe(1008);
    }
  });
});
