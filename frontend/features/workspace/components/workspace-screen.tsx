"use client";

import { Suspense } from "react";
import AccountStatus from "@/components/shared/account-status";
import { useMe } from "@/hooks/use-me";
import { WorkspaceQueryProvider } from "@/providers/workspace-query-provider";
import { WorkspaceManager } from "@/features/workspace/components/workspace-manager";

export function WorkspaceScreen() {
  const { me, loading } = useMe();
  return (
    <div className="wm-settings min-h-screen bg-background">
      {loading || !me ? <AccountStatus loading={loading} />
        : <WorkspaceQueryProvider key={me.id}>
          <Suspense fallback={<AccountStatus loading={true} />}><WorkspaceManager me={me} /></Suspense>
        </WorkspaceQueryProvider>}
    </div>
  );
}
