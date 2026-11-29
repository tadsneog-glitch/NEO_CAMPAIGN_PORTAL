/** Only allow same-site relative redirect targets (blocks open redirects). */
export function safeNext(raw: unknown, fallback = "/account"): string {
  return typeof raw === "string" && /^\/(?!\/)[A-Za-z0-9/_\-?=&.%]*$/.test(raw) ? raw : fallback;
}
