import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, AUTH_CHANGED } from "@/lib/api";
import { Button } from "@/components/ui/button";

// Mount separately for each user and purpose. Never fetch a token on page load.
export default function TokenDisclosure({ children, show = "내 토큰", hide = "토큰 숨기기" }: {
  children: (token: string) => ReactNode;
  show?: string;
  hide?: string;
}) {
  const [token, setToken] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  function clear() {
    request.current?.abort();
    request.current = null;
    setToken("");
    setError(false);
    setBusy(false);
  }

  useEffect(() => {
    window.addEventListener(AUTH_CHANGED, clear);
    window.addEventListener("storage", clear);
    window.addEventListener("pagehide", clear);
    return () => {
      request.current?.abort();
      window.removeEventListener(AUTH_CHANGED, clear);
      window.removeEventListener("storage", clear);
      window.removeEventListener("pagehide", clear);
    };
  }, []);

  async function reveal() {
    if (token || busy) return clear();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setError(false);
    setBusy(true);
    try {
      const result = await api<{ token: string }>("/me/token", { signal, cache: "no-store" });
      if (signal.aborted) return;
      if (!/^[A-Za-z0-9]{8}$/.test(result.token)) throw new Error();
      setToken(result.token);
    } catch {
      if (!signal.aborted) setError(true);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return <>
    <Button type="button" variant="outline" size="sm" aria-expanded={!!token}
      onClick={reveal}>{busy ? "조회 취소" : token ? hide : show}</Button>
    {error && <span role="alert" className="w-full text-st11 text-body">토큰을 불러오지 못했어요. 다시 시도해 주세요.</span>}
    {token && children(token)}
  </>;
}
