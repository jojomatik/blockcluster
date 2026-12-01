/**
 * Returns what the current user may do with the server of the given name.
 *
 * Only a UI hint. The server enforces the real permissions.
 */
export function useServerPermissions(serverName: string) {
  const auth = useAuth();
  return {
    canOperate: computed(() => auth.can(serverName, "operator")),
    canManage: computed(() => auth.can(serverName, "manager")),
  };
}
