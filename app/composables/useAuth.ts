import type { AuthUser, ServerRole } from "#shared/components/auth";
import { hasServerRole } from "#shared/components/auth";

/**
 * Provides the authentication state of the current visitor and helpers to change it.
 *
 * The state is only a hint for the UI. The server enforces all permissions.
 */
export function useAuth() {
  const user = useState<AuthUser | null>("auth-user", () => null);
  const setupRequired = useState<boolean>("auth-setup-required", () => false);
  const requestFetch = useRequestFetch();

  const isAdmin = computed(() => user.value?.role === "admin");

  /**
   * Connects the socket for logged in users and disconnects it otherwise.
   */
  function syncSocket() {
    if (!import.meta.client) return;
    const socket = useSocket();
    if (user.value) {
      if (!socket.connected) socket.connect();
    } else if (socket.connected) {
      socket.disconnect();
    }
  }

  async function refresh() {
    const status = await requestFetch<{
      setupRequired: boolean;
      user: AuthUser | null;
    }>("/api/auth/status");
    setupRequired.value = status.setupRequired;
    user.value = status.user;
    syncSocket();
  }

  async function login(username: string, password: string) {
    await $fetch("/api/auth/login", {
      method: "POST",
      body: { username, password },
    });
    await refresh();
  }

  async function setup(username: string, password: string) {
    await $fetch("/api/auth/setup", {
      method: "POST",
      body: { username, password },
    });
    await refresh();
  }

  async function logout() {
    try {
      await $fetch("/api/auth/logout", { method: "POST" });
    } finally {
      user.value = null;
      syncSocket();
    }
  }

  /**
   * Whether the user may perform actions requiring the given role on the server. Unknown users are not restricted in the UI.
   */
  function can(serverName: string, role: ServerRole): boolean {
    return !user.value || hasServerRole(user.value, serverName, role);
  }

  return { user, setupRequired, isAdmin, refresh, login, setup, logout, can };
}
