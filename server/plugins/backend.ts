import { Server as Engine } from "engine.io";
import type { ErrorCallback } from "engine.io";
import { defineEventHandler } from "h3";
import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";
import { io, port, startBackend, stopBackend, version } from "../backend";

interface NitroNodePeer {
  _internal: { nodeReq: IncomingMessage };
  websocket: unknown;
}

interface EngineWebSocketBridge {
  prepare(request: IncomingMessage): void;
  verify(
    request: IncomingMessage,
    upgrade: boolean,
    callback: ErrorCallback,
  ): void;
  onWebSocket(
    request: IncomingMessage,
    socket: IncomingMessage["socket"],
    websocket: WebSocket,
  ): void;
}

export default defineNitroPlugin(async (nitroApp) => {
  const engine = new Engine();
  const engineBridge = engine as unknown as EngineWebSocketBridge;
  io.bind(engine);

  // Hand all socket.io requests over to the engine, both long polling and websocket upgrades.
  const socketHandler = defineEventHandler({
    handler(event) {
      engine.handleRequest(event.node.req, event.node.res);
      event._handled = true;
    },
    websocket: {
      open(peer) {
        const nodePeer = peer as unknown as NitroNodePeer;
        const nodeContext = nodePeer._internal.nodeReq;
        engineBridge.prepare(nodeContext);
        const rejectUpgrade: ErrorCallback = (code, context) => {
          if (code === undefined) return;
          engine.emit("connection_error", {
            req: nodeContext,
            code,
            message: Engine.errorMessages[code],
            context,
          });
          peer.close(1008, Engine.errorMessages[code]);
        };
        engineBridge.verify(nodeContext, true, (code, context) => {
          if (code !== undefined) {
            rejectUpgrade(code, context);
            return;
          }
          const query = new URL(nodeContext.url ?? "/", "http://localhost")
            .searchParams;
          if (
            !query.get("sid") &&
            query.get("EIO") !== "4" &&
            !engine.opts.allowEIO3
          ) {
            rejectUpgrade(Engine.errors.UNSUPPORTED_PROTOCOL_VERSION, {
              protocol: 3,
            });
            return;
          }
          engineBridge.onWebSocket(
            nodeContext,
            nodeContext.socket,
            nodePeer.websocket as WebSocket,
          );
        });
      },
    },
  });
  nitroApp.router.use("/socket.io/", socketHandler);

  // H3's resolver can stop at an unrelated lazy middleware before reaching the router.
  const websocket = nitroApp.h3App.websocket;
  const resolveWebSocket = websocket.resolve;
  websocket.resolve = (info) => {
    const url =
      "request" in info
        ? info.request.url
        : "url" in info
          ? info.url
          : undefined;
    if (typeof url === "string") {
      const path = new URL(url, "http://localhost").pathname;
      if (path === "/socket.io/" || path === "/socket.io")
        return socketHandler.__websocket__ ?? {};
    }
    return resolveWebSocket?.(info) ?? {};
  };

  await startBackend();
  console.log(`Backend (revision ${version}) running on port ${port}.`);

  nitroApp.hooks.hook("close", async () => {
    await stopBackend();
    engine.close();
  });
});
