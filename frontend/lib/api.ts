// 간단한 API 클라이언트 + JWT 저장(localStorage). 동일 출처(/api)이므로 CORS 불필요.

const JWT_KEY = "wm_jwt";
export const AUTH_CHANGED = "wm_auth_changed";

// Pin protected views to the session that loaded them, even before the browser
// delivers a cross-tab storage event. Same-tab password rotation is intentional.
let view: { token: string | null } | undefined;

export function bindSession(token: string) {
  const current = { token };
  view = current;
  return () => { if (view === current) view = undefined; };
}

function checkSession(token: string | null) {
  if (token !== getJwt() || (view && token !== view.token)) {
    throw { status: 409, message: "로그인 계정이 바뀌었어요. 화면을 다시 열어 주세요." } as ApiError;
  }
}

export function saveJwt(t: string) {
  if (typeof window !== "undefined") {
    checkSession(getJwt());
    localStorage.setItem(JWT_KEY, t);
    if (view) view.token = t;
    window.dispatchEvent(new Event(AUTH_CHANGED));
  }
}
export function getJwt(): string | null {
  return typeof window !== "undefined" ? localStorage.getItem(JWT_KEY) : null;
}
export function clearJwt() {
  if (typeof window !== "undefined") {
    if (view && view.token !== getJwt()) return;
    localStorage.removeItem(JWT_KEY);
    if (view) view.token = null;
    window.dispatchEvent(new Event(AUTH_CHANGED));
  }
}

export interface ApiError {
  status: number;
  message: string;
  data?: unknown;
}

export async function api<T = any>(
  path: string,
  opts: RequestInit = {},
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((opts.headers as Record<string, string>) || {}),
  };
  const jwt = getJwt();
  checkSession(jwt);
  if (jwt) headers["Authorization"] = `Bearer ${jwt}`;

  const res = await fetch(`/api${path}`, { ...opts, headers });
  const text = await res.text();
  checkSession(jwt);
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const detail = data?.detail;
    const message =
      (detail && (detail.message || (typeof detail === "string" ? detail : null))) ||
      data?.message ||
      `요청 실패 (${res.status})`;
    throw { status: res.status, message, data } as ApiError;
  }
  return data as T;
}

// 인증 헤더를 붙여 파일을 받아 브라우저 다운로드를 트리거한다.
export async function downloadFile(path: string, fallbackName: string, signal?: AbortSignal) {
  const jwt = getJwt();
  checkSession(jwt);
  const res = await fetch(`/api${path}`, {
    signal,
    headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
  });
  if (!res.ok) throw { status: res.status, message: `다운로드 실패 (${res.status})` } as ApiError;
  const blob = await res.blob();
  checkSession(jwt);
  if (signal?.aborted) return;
  const cd = res.headers.get("Content-Disposition") || "";
  const m = cd.match(/filename="?([^"]+)"?/);
  const name = m ? m[1] : fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
