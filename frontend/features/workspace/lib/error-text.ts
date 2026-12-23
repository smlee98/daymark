export function errorText(error: unknown, fallback: string) {
  if (typeof error !== "object" || !error || !("status" in error) || !("message" in error)) return fallback;
  const { status, message } = error;
  return typeof status === "number" && status < 500 && status !== 422 && typeof message === "string" && message
    ? message : fallback;
}
