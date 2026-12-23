import { useCallback, useEffect, useRef, useState } from "react";

import { api, type ApiError } from "@/lib/api";

interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

function initial<T>(url: string | null) {
  return { url, items: [] as T[], cursor: null as string | null, page: 1,
    exhausted: false, loading: !!url, err: "" };
}

// Both list styles use the same cursor and cancellation rules. Never render a
// previous filter's rows while waiting for the new first page.
function useCursor<T>(path: string, limit: number, enabled: boolean) {
  const url = enabled ? path + (path.includes("?") ? "&" : "?") + "limit=" + limit : null;
  const [state, setState] = useState(() => initial<T>(url));
  if (state.url !== url) setState(initial<T>(url));

  const current = useRef<AbortController | null>(null);
  const activeUrl = useRef<string | null>(null);
  const request = useCallback(async (target = 1, previous?: typeof state) => {
    if (!url || activeUrl.current !== url) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    let items = previous?.items ?? [];
    let cursor = previous?.cursor ?? null;
    try {
      do {
        const query = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
        const result = await api<Page<T>>(url + query, { signal });
        if (signal.aborted) return;
        items = [...items, ...result.items];
        cursor = result.next_cursor;
      } while (cursor && target > 1 && items.length < target * limit);
      const page = Math.min(target, Math.max(1, Math.ceil(items.length / limit)));
      setState({ url, items, cursor, exhausted: !cursor, loading: false, err: "", page });
    } catch (error) {
      if (!signal.aborted) setState(s => ({ ...s, loading: false, err: (error as ApiError).message }));
    }
  }, [url, limit]);

  useEffect(() => {
    activeUrl.current = url;
    void request();
    return () => {
      activeUrl.current = null;
      current.current?.abort();
    };
  }, [request, url]);

  const reload = useCallback(() => {
    if (!url || activeUrl.current !== url) return Promise.resolve();
    setState(s => ({ ...s, loading: true, err: "" }));
    return request();
  }, [request, url]);

  const more = useCallback(async (target: number) => {
    if (!url || activeUrl.current !== url || state.loading) return;
    setState(s => ({ ...s, loading: true, err: "" }));
    await request(target, state);
  }, [request, state, url]);

  const goto = useCallback(async (target: number) => {
    if (state.loading || !url || activeUrl.current !== url) return;
    const page = Math.max(1, target);
    if (state.exhausted || state.items.length >= page * limit) {
      const last = Math.max(1, Math.ceil(state.items.length / limit));
      setState(s => ({ ...s, page: Math.min(page, last) }));
    } else {
      await more(page);
    }
  }, [state, url, limit, more]);

  return { ...state, reload, more, goto };
}

export function usePaged<T>(path: string, limit = 20) {
  const { items, cursor, loading, err, reload, more } = useCursor<T>(path, limit, true);
  const loadMore = useCallback(() => {
    if (cursor) return more(1);
  }, [cursor, more]);
  return { items, hasMore: !!cursor, loading, err, reload, loadMore };
}

export function usePageWindow<T>(path: string, pageSize = 15, enabled = true) {
  const { items, page, exhausted, loading, err, reload, goto } = useCursor<T>(path, pageSize, enabled);
  const totalPages = exhausted ? Math.max(1, Math.ceil(items.length / pageSize)) : null;
  const pageItems = items.slice((page - 1) * pageSize, page * pageSize);
  const hasNext = enabled && (!exhausted || page < (totalPages ?? 1));
  return { pageItems, count: items.length, exhausted, page, totalPages, hasNext, loading, err, reload, goto };
}
