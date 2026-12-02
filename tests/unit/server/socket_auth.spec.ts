import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "socket.io";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  closeConfigStore,
  initializeConfigStore,
} from "#server/db/config_store.ts";
import {
  createFirstAdmin,
  createSession,
  createUser,
  setServerRoles,
} from "#server/db/auth_store.ts";
import { hashToken } from "#server/utils/auth.ts";
import {
  attachSocketAuth,
  refreshSocketAccess,
  serverRoom,
} from "#server/utils/socket_auth.ts";

type Middleware = (
  socket: FakeSocket,
  next: (error?: Error) => void,
) => Promise<void>;

class FakeSocket {
  rooms = new Set<string>();
  data: Record<string, unknown> = {};
  disconnected = false;
  request: { headers: { cookie?: string } };
  constructor(cookie?: string) {
    this.request = { headers: { cookie } };
  }
  join(room: string) {
    this.rooms.add(room);
  }
  leave(room: string) {
    this.rooms.delete(room);
  }
  disconnect() {
    this.disconnected = true;
  }
  packetMiddleware?: (
    packet: unknown[],
    next: (error?: Error) => void,
  ) => Promise<void>;
  use(handler: FakeSocket["packetMiddleware"]) {
    this.packetMiddleware = handler;
  }
}

class FakeIo {
  middleware?: Middleware;
  connection?: (socket: FakeSocket) => void;
  sockets: FakeSocket[] = [];
  use(handler: Middleware) {
    this.middleware = handler;
  }
  on(_event: string, handler: (socket: FakeSocket) => void) {
    this.connection = handler;
  }
  fetchSockets() {
    return Promise.resolve(this.sockets);
  }
  async connect(cookie?: string) {
    const socket = new FakeSocket(cookie);
    let error: Error | undefined;
    await this.middleware!(socket, (e) => (error = e));
    if (!error) {
      this.sockets.push(socket);
      this.connection!(socket);
    }
    return { socket, error };
  }
}

const admin = { userId: "admin", role: "admin" as const };
const serverNames = ["survival", "creative"];
let basePath: string;

beforeAll(async () => {
  basePath = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-socket-"));
  await initializeConfigStore(basePath);
  await createFirstAdmin("admin", "admin", "h");
  await createUser(admin, {
    id: "alice",
    username: "alice",
    passwordHash: "h",
    role: "user",
  });
  const future = new Date(Date.now() + 60_000);
  await createSession(admin, hashToken("admin-token"), future);
  await createSession(
    { userId: "alice", role: "user" },
    hashToken("alice-token"),
    future,
  );
  await setServerRoles(admin, "alice", { survival: "viewer" });
});

afterAll(async () => {
  await closeConfigStore();
  fs.rmSync(basePath, { recursive: true, force: true });
});

describe("socket authentication", () => {
  it("rejects unauthenticated connections", async () => {
    const io = new FakeIo();
    attachSocketAuth(io as unknown as Server, () => serverNames);
    expect((await io.connect()).error?.message).toBe("unauthorized");
    expect((await io.connect("blockcluster_session=nope")).error?.message).toBe(
      "unauthorized",
    );
  });

  it("only joins the rooms of servers the user may view", async () => {
    const io = new FakeIo();
    attachSocketAuth(io as unknown as Server, () => serverNames);
    const { socket: adminSocket } = await io.connect(
      "blockcluster_session=admin-token",
    );
    const { socket: aliceSocket } = await io.connect(
      "blockcluster_session=alice-token",
    );
    expect([...adminSocket.rooms].sort()).toEqual(
      serverNames.map(serverRoom).sort(),
    );
    expect([...aliceSocket.rooms]).toEqual([serverRoom("survival")]);
  });

  it("updates rooms and disconnects ended sessions on refresh", async () => {
    const io = new FakeIo();
    attachSocketAuth(io as unknown as Server, () => serverNames);
    const { socket } = await io.connect("blockcluster_session=alice-token");

    await setServerRoles(admin, "alice", { creative: "viewer" });
    await refreshSocketAccess(io as unknown as Server, serverNames);
    expect([...socket.rooms]).toEqual([serverRoom("creative")]);
    expect(socket.disconnected).toBe(false);

    await createSession(
      { userId: "alice", role: "user" },
      hashToken("temporary"),
      new Date(Date.now() - 1000),
    );
    socket.data.token = "temporary";
    await refreshSocketAccess(io as unknown as Server, serverNames);
    expect(socket.disconnected).toBe(true);
  });

  it("re-checks the session on every incoming packet", async () => {
    const io = new FakeIo();
    attachSocketAuth(io as unknown as Server, () => serverNames);
    const { socket } = await io.connect("blockcluster_session=admin-token");
    let error: Error | undefined;
    await socket.packetMiddleware!(["event"], (e) => (error = e));
    expect(error).toBeUndefined();
    socket.data.token = "expired";
    await socket.packetMiddleware!(["event"], (e) => (error = e));
    expect(error?.message).toBe("unauthorized");
    expect(socket.disconnected).toBe(true);
  });
});
