/** Our database functions raise friendly messages (SQLSTATE P0001); anything else is shown generically. */
export function friendly(error: { code?: string; message?: string } | null | undefined, fallback = "Something went wrong. Please try again."): string {
  if (!error) return fallback;
  return error.code === "P0001" && error.message ? error.message : fallback;
}
export const MESSAGE_BUCKET = "message-files";
