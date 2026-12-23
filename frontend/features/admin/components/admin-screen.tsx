"use client";

import AccountStatus from "@/components/shared/account-status";

import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Info } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Suspense, useEffect } from "react";

import AdminAudit from "@/features/admin/components/admin-audit";
import AdminDashboard from "@/features/admin/components/admin-dashboard";
import AdminMcp from "@/features/admin/components/admin-mcp";
import AdminReports from "@/features/admin/components/admin-reports";
import AdminSettings from "@/features/admin/components/admin-settings";
import AdminUsers from "@/features/admin/components/admin-users";
import AppShell from "@/components/layout/app-shell";
import { isFeatureTabAvailable, useFeatures } from "@/hooks/use-features";
import { useMe } from "@/hooks/use-me";

import { INSTALLATION_NAV, legacyDashboardHref, movedInstallationTab } from "@/lib/workspace-navigation";

export default function AdminScreen() {
  return <Suspense fallback={<p role="status">불러오는 중…</p>}><Installation /></Suspense>;
}

function Installation() {
  const { me, loading } = useMe();
  const { features, error } = useFeatures();
  const router = useRouter();
  const params = useSearchParams();
  const selectedTab = params.get("tab") || "users";
  const moved = movedInstallationTab(selectedTab);
  const target = moved ? legacyDashboardHref(selectedTab, params) : undefined;
  const items = INSTALLATION_NAV.filter(({ key }) => isFeatureTabAvailable(key, features));
  const tab = items.some(({ key }) => key === selectedTab) ? selectedTab : selectedTab === "mcp" ? "" : "users";

  useEffect(() => {
    if (loading || !me) return;
    if (target) router.replace(target);
    else if (me.role === "user") router.replace("/workspaces");
  }, [loading, me, router, target]);

  if (loading || !me) return <AccountStatus loading={loading} />;
  if (me.role === "user" || moved) return null;

  return (
    <AppShell me={me} items={items} active={tab} onSelect={key => { if (key !== selectedTab) router.push("/admin?tab=" + key); }}>
      {tab === "dashboard" && (
        <div className="wm-settings grid min-w-0 gap-5">
          <h1 className="m-0 text-t3 font-semibold">계정별 집계</h1>
          <AccountScopeNotice />
          <AdminDashboard key={me.id + ":" + params.toString()} />
        </div>
      )}
      {tab === "users" && (
        <div className="wm-settings grid min-w-0 gap-5">
          <h1 className="m-0 text-t3 font-semibold">사용자 관리</h1>
          <AccountScopeNotice />
          <AdminUsers key={me.id + ":" + me.role} me={me} />
        </div>
      )}
      {tab === "reports" && (
        <div className="wm-settings grid min-w-0 gap-5">
          <h1 className="m-0 text-t3 font-semibold">계정 보고서</h1>
          <AccountScopeNotice />
          <AdminReports key={me.id} />
        </div>
      )}
      {tab === "settings" && (
        <>
          <h1 className="wm-settings m-0 mb-4 text-t3 font-semibold">설정</h1>
          <AdminSettings me={me} />
        </>
      )}
      {selectedTab === "mcp" && (
        <div className="wm-settings grid min-w-0 gap-5">
          <h1 className="m-0 text-t3 font-semibold">MCP 관리</h1>
          {tab === "mcp" ? <AdminMcp key={me.id} /> : !error && <p role="status">
            {features ? "이 설치에서는 MCP 관리를 사용할 수 없어요." : "연동 상태를 확인하고 있어요."}
          </p>}
        </div>
      )}
      {tab === "audit" && <AdminAudit />}
    </AppShell>
  );
}

function AccountScopeNotice() {
  return <Alert role="note" className="border-transparent bg-accent/60 px-4 py-3">
    <Info aria-hidden="true" className="text-accent-foreground" />
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <p className="break-keep text-t7 text-body">공간에 소속된 기록은 포함하지 않아요. 조직에 참여했거나 기록을 이전한 계정은 계정별 집계와 보고서에서 제외돼요.</p>
      <Link href="/workspaces" className="text-t7 font-semibold text-accent-foreground underline-offset-4 hover:underline">공간별 업무 통계 보기</Link>
    </div>
  </Alert>;
}
