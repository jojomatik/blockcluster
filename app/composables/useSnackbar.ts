export type SnackbarMessage = {
  message: string;
  type?: "error" | "success" | string;
};

export const snackbarKey = "addSnackbar";

/**
 * Returns a function that shows a message in the global snackbar provided by `app.vue`.
 */
export function useSnackbar(): (data: SnackbarMessage) => void {
  return inject<(data: SnackbarMessage) => void>(snackbarKey, () => {});
}
