import { useQuery } from "@tanstack/react-query";
import { listTasks, taskPath } from "@/features/task/api/tasks";

export function useWorkspaceTasks(workspaceId: string, enabled = true) {
  return useQuery({
    enabled, queryKey: [taskPath(workspaceId)],
    queryFn: ({ signal }) => listTasks(workspaceId, signal),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
}
