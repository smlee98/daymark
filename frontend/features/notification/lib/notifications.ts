import { api, getJwt, type ApiError } from "@/lib/api";
import { scmUrl } from "@/lib/scm-url";

export interface Notice {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: string;
}

export function notificationHref(raw: string | null, returnSpace?: string) {
  if (!raw || /[\\\x00-\x1f\x7f]/.test(raw)) return null;
  if (returnSpace && raw.startsWith("/dashboard?")) {
    const url = new URL(raw, window.location.origin);
    if (!url.searchParams.has("space")) url.searchParams.set("space", returnSpace);
    return url.pathname + url.search + url.hash;
  }
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return scmUrl(raw);
}

export const NOTICES_READ = "wm_notices_read";
export const NOTICES_DENIED = "wm_notices_denied";

export async function markRead(id?: string) {
  const session = getJwt();
  try {
    const result = await api<{ ok?: boolean } | null>(
      id ? "/me/notifications/" + encodeURIComponent(id) + "/read" : "/me/notifications/read-all",
      { method: "POST" },
    );
    if (result?.ok === false) throw { status: 404 };
  } catch (error) {
    if (session === getJwt() && [401, 403, 404].includes((error as ApiError).status)) {
      window.dispatchEvent(new Event(NOTICES_DENIED));
    }
    throw error;
  }
  if (session !== getJwt()) return;
  window.dispatchEvent(new CustomEvent(NOTICES_READ, { detail: id ?? null }));
}
