"use client";

import AccountStatus from "@/components/shared/account-status";

import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

import AdminUserGoals from "@/features/admin/components/admin-user-goals";
import AdminUserIssues from "@/features/admin/components/admin-user-issues";
import AdminUserSummaries from "@/features/admin/components/admin-user-summaries";
import AppShell from "@/components/layout/app-shell";
import WorkCalendar from "@/features/calendar/components/work-calendar";
import { Alert } from "@/components/ui/alert";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminPeriod, type Period } from "@/features/admin/lib/admin-period";
import { api, type ApiError } from "@/lib/api";
import { isFeatureTabAvailable, useFeatures } from "@/hooks/use-features";
import { useMe } from "@/hooks/use-me";
import { INSTALLATION_NAV } from "@/lib/workspace-navigation";

const views = { calendar: "캘린더", issues: "이슈", goals: "목표", work: "업무" };
const modes = { daily: "day", weekly: "week", monthly: "month" } as const;

export default function UserWorkScreen() {
  return <Suspense fallback={<p role="status">불러오는 중…</p>}><Detail /></Suspense>;
}

function Detail() {
  const { me, loading } = useMe();
  const { features } = useFeatures();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const { period, date } = adminPeriod(params);
  const query = new URLSearchParams({ period, date }).toString();
  useEffect(() => {
    if (me?.role === "user") router.replace("/workspaces");
  }, [me, router]);
  if (loading || !me) return <AccountStatus loading={loading} />;
  if (me.role === "user") return null;

  return <AppShell me={me} items={INSTALLATION_NAV.filter(({ key }) => isFeatureTabAvailable(key, features))}
    active="dashboard" onSelect={key => router.push("/admin?tab=" + key)}>
    <div className="wm-settings grid min-w-0 gap-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2 justify-self-start text-accent-foreground">
        <a href={"/admin?tab=dashboard&" + query}><ArrowLeft aria-hidden="true" />계정별 집계로</a>
      </Button>
      <UserWork key={me.id + ":" + id + ":" + query} id={id} query={query} period={params.has("period") ? period : "monthly"} date={date} />
    </div>
  </AppShell>;
}

function UserWork({ id, query, period, date }: { id: string; query: string; period: Period; date: string }) {
  const [view, setView] = useState<keyof typeof views>("calendar");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const deny = useCallback(() => {
    setName("");
    setError("이 사용자의 업무를 볼 수 없어요.");
  }, []);

  useEffect(() => {
    // Unlike the account directory, the legacy dashboard excludes migrated accounts.
    const controller = new AbortController();
    const { signal } = controller;
    api<{ rows: { user_id: string; display_name: string }[] }>("/admin/dashboard?" + query, { signal, cache: "no-store" })
      .then(({ rows }) => {
        if (signal.aborted) return;
        const row = rows.find(item => item.user_id === id);
        if (row) setName(row.display_name || "사용자");
        else setError("계정별 집계에 포함되지 않는 계정이에요.");
      })
      .catch((e: ApiError) => {
        if (signal.aborted) return;
        if ([401, 403, 404].includes(e.status)) deny();
        else setError("사용자 정보를 확인하지 못했어요.");
      });
    return () => controller.abort();
  }, [id, query, revision, deny]);

  if (error) return <Alert variant="destructive" className="grid gap-2">
    <p>{error}</p>
    <Button type="button" variant="outline" className="justify-self-start"
      onClick={() => { setError(""); setRevision(value => value + 1); }}>다시 시도</Button>
  </Alert>;
  if (!name) return <p role="status">조회 대상을 확인하고 있어요.</p>;
  return <>
    <h1 className="m-0 text-t3 font-semibold [overflow-wrap:anywhere]">{name} 님의 업무</h1>
    <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1 sm:w-fit" role="group" aria-label="업무 보기">
      {(Object.keys(views) as (keyof typeof views)[]).map(key =>
        <Button type="button" key={key} aria-pressed={view === key}
          variant="ghost" className="min-w-0 px-1 text-body aria-pressed:bg-card aria-pressed:text-accent-foreground sm:px-4" onClick={() => setView(key)}>{views[key]}</Button>)}
    </div>
    {view === "calendar" && <>
      <p className="text-st11 text-body">날짜를 선택해 해당 날짜의 업무를 확인하세요. 이 화면에서는 기록을 수정할 수 없어요.</p>
      <WorkCalendar source={{ userId: id }} initialDate={date} initialMode={modes[period]} onAccessDenied={deny} />
    </>}
    {view === "issues" && <AdminUserIssues userId={id} onAccessDenied={deny} />}
    {view === "goals" && <AdminUserGoals userId={id} onAccessDenied={deny} />}
    {view === "work" && <AdminUserSummaries userId={id} onAccessDenied={deny} />}
  </>;
}
