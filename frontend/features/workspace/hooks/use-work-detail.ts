import { useId, useRef, useState, type MouseEvent } from "react";

import { readLocation } from "@/features/workspace/lib/work-navigation";

type Location = ReturnType<typeof readLocation>;
type Origin = { location: Location; space: string; session: string };

// Only an in-app navigation has a mounted list to return to. A pasted URL,
// reload or new tab must continue to work as a standalone detail page.
export function useWorkDetail(route: Location) {
  const session = useId();
  const [origin, setOrigin] = useState<Origin | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const background = origin && route.target && origin.space === route.space ? origin : null;

  function open(url: URL, space: string, trigger: HTMLElement | null) {
    if (url.origin !== window.location.origin || url.pathname !== "/workspaces" || route.account ||
        route.invalid || (route.target && !background)) return false;
    const next = readLocation(url.pathname, url.searchParams);
    if (!next.target || next.space !== space) return false;
    if (url.href === window.location.href) return true;
    const source = background ?? { location: route, space, session };
    if (!background) {
      opener.current = trigger;
      setOrigin(source);
    }
    const entry = window.history.state?.workDetail;
    const depth = background && entry?.session === source.session ? entry.depth + 1 : 1;
    window.history.pushState({ workDetail: { session: source.session, depth } }, "", url.pathname + url.search);
    return true;
  }

  function follow(event: MouseEvent, space?: string) {
    if (!space || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element && event.target.closest("a");
    if (!link || link.target || link.hasAttribute("download")) return;
    if (open(new URL(link.href), space, link)) event.preventDefault();
  }

  function close() {
    const entry = window.history.state?.workDetail;
    if (background && entry?.session === background.session && Number.isSafeInteger(entry.depth) && entry.depth > 0) {
      window.history.go(-entry.depth);
    }
  }

  return { location: background?.location ?? route, detail: background ? route.target : undefined, opener, open, follow, close };
}
