import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { api, AUTH_CHANGED, bindSession, clearJwt, getJwt, type ApiError } from "@/lib/api";

export interface Me {
  id: string;
  login_id: string | null;
  email: string | null;
  name: string;
  display_name: string;
  role: "user" | "admin" | "root";
  status: string;
}

// 인증 가드 훅: JWT 없으면 /login. /me 401이면 토큰 폐기 후 /login.
export function useMe() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let session = getJwt();
    if (!session) {
      router.replace("/login");
      return;
    }
    const release = bindSession(session);
    const controller = new AbortController();
    function localChange() {
      session = getJwt();
      if (!session) {
        controller.abort();
        setMe(null);
        setLoading(true);
      }
    }
    function recheck() {
      const current = getJwt();
      if (controller.signal.aborted || current === session) return;
      controller.abort();
      setMe(null);
      setLoading(true);
      // Discard all account-specific state, drafts, and cached queries.
      window.location.replace(current ? "/workspaces" : "/login");
    }
    window.addEventListener(AUTH_CHANGED, localChange);
    window.addEventListener("storage", recheck);
    window.addEventListener("pageshow", recheck);
    document.addEventListener("visibilitychange", recheck);
    api<Me>("/me", { signal: controller.signal })
      .then((m) => { if (!controller.signal.aborted) setMe(m); })
      .catch((ex: ApiError) => {
        if (!controller.signal.aborted && session === getJwt() && ex.status === 401) {
          clearJwt();
          router.replace("/login");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => {
      controller.abort();
      release();
      window.removeEventListener(AUTH_CHANGED, localChange);
      window.removeEventListener("storage", recheck);
      window.removeEventListener("pageshow", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [router]);

  return { me, loading };
}

export function logout(router: ReturnType<typeof useRouter>) {
  clearJwt();
  router.replace("/login");
}
