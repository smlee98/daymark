import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";

export function useSpaceList<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: [path], enabled, gcTime: 0,
    queryFn: ({ signal }) => api<T[]>(path, { signal, cache: "no-store" }),
  });
}
