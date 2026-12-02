/**
 * Redirects visitors to the setup or login page until they are authenticated and keeps non-admins out of the user management and admin pages.
 */
export default defineNuxtRouteMiddleware(async (to) => {
  const auth = useAuth();
  await auth.refresh();

  if (auth.setupRequired.value) {
    return to.path === "/setup" ? undefined : navigateTo("/setup");
  }
  if (!auth.user.value) {
    return to.path === "/login" ? undefined : navigateTo("/login");
  }
  if (to.path === "/login" || to.path === "/setup") return navigateTo("/");
  if (
    (to.path.startsWith("/users") || to.path.startsWith("/admin")) &&
    !auth.isAdmin.value
  ) {
    return navigateTo("/");
  }
});
