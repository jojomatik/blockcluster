import type { Server as SocketServer } from "socket.io";
import { hasServerRole, type AuthUser } from "#shared/components/auth";
import { SESSION_COOKIE, parseCookieHeader, resolveToken } from "./auth";

const roomPrefix = "server:";

/**
 * The room that receives the updates of a server. Only sockets of users who may view the server are members.
 */
export function serverRoom(serverName: string): string {
  return roomPrefix + serverName;
}

function desiredRooms(user: AuthUser, serverNames: string[]): Set<string> {
  return new Set(
    serverNames
      .filter((name) => hasServerRole(user, name, "viewer"))
      .map(serverRoom),
  );
}

interface RoomMember {
  rooms: Set<string>;
  join(room: string): void | Promise<void>;
  leave(room: string): void | Promise<void>;
}

async function syncRooms(
  member: RoomMember,
  user: AuthUser,
  serverNames: string[],
): Promise<void> {
  const desired = desiredRooms(user, serverNames);
  for (const room of member.rooms) {
    if (room.startsWith(roomPrefix) && !desired.has(room))
      await member.leave(room);
  }
  for (const room of desired) {
    if (!member.rooms.has(room)) await member.join(room);
  }
}

/**
 * Requires a valid session cookie for every socket connection and every incoming packet, and places the socket in the
 * rooms of the servers its user may view.
 */
export function attachSocketAuth(
  io: SocketServer,
  getServerNames: () => string[],
): void {
  io.use(async (socket, next) => {
    try {
      const token = parseCookieHeader(
        socket.request.headers.cookie,
        SESSION_COOKIE,
      );
      const user = await resolveToken(token);
      if (!user) return next(new Error("unauthorized"));
      socket.data.token = token;
      socket.data.userId = user.id;
      await syncRooms(socket, user, getServerNames());
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    socket.use(async (_packet, next) => {
      const user = await resolveToken(socket.data.token as string | undefined);
      if (!user) {
        socket.disconnect(true);
        return next(new Error("unauthorized"));
      }
      next();
    });
  });
}

/**
 * Re-evaluates all connected sockets: sockets whose session ended are disconnected, all others get the rooms matching
 * their current permissions. Call after logins end, roles change, users are deleted or servers are added.
 */
export async function refreshSocketAccess(
  io: SocketServer,
  serverNames: string[],
): Promise<void> {
  for (const socket of await io.fetchSockets()) {
    const user = await resolveToken(socket.data.token as string | undefined);
    if (!user) {
      socket.disconnect(true);
      continue;
    }
    await syncRooms(socket, user, serverNames);
  }
}
