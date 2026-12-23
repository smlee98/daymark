import { EmptyList } from "@/components/shared/list-state";
import { UsersRound } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { adminPeriod, periods, type Period } from "@/features/admin/lib/admin-period";
import { api, type ApiError } from "@/lib/api";
import { fmtDateTime } from "@/lib/date/format-date-time";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/shared/date-picker";
import { Label } from "@/components/ui/label";

interface Row {
  user_id: string;
  display_name: string;
  role: string;
  summaries: number;
  issues_opened: number;
  issues_resolved: number;
  goals_set: number;
  goals_achieved: number;
  last_active_at: string | null;
}
interface Dash {
  period_type: string;
  period_start: string;
  period_end: string;
  rows: Row[];
}


export default function AdminDashboard() {
  const params = useSearchParams();
  const [filter, setFilter] = useState(() => adminPeriod(params));
  const dateId = useId();
  const query = new URLSearchParams(filter).toString();
  return <section className="wm-settings grid min-w-0 gap-4" aria-label="집계 조회">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div role="group" aria-label="집계 기간" className="grid w-full grid-cols-3 gap-1 rounded-xl bg-muted p-1 sm:w-auto">
        {(Object.keys(periods) as Period[]).map(period => <Button key={period} type="button"
          aria-pressed={filter.period === period} variant="ghost"
          className="px-3 text-body aria-pressed:bg-card aria-pressed:text-accent-foreground"
          onClick={() => setFilter({ ...filter, period })}>{periods[period]}</Button>)}
      </div>
      <div className="grid w-48 max-w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-2 text-body">
        <Label className="shrink-0 text-t7" htmlFor={dateId}>기준일</Label>
        <DatePicker id={dateId} label="기준일" value={filter.date}
          onChange={date => setFilter({ ...filter, date })} />
      </div>
    </div>
    {filter.date ? <Results key={query} query={query} /> : <p role="status">기준일을 선택해 주세요.</p>}
  </section>;
}

function Results({ query }: { query: string }) {
  const [data, setData] = useState<Dash | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    api<Dash>("/admin/dashboard?" + query, { signal, cache: "no-store" })
      .then(result => { if (!signal.aborted) setData(result); })
      .catch((ex: ApiError) => {
        if (!signal.aborted) setError([401, 403].includes(ex.status)
          ? "계정별 집계를 볼 수 없어요." : "업무 집계를 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, [query, revision]);

  if (error) return <Alert variant="destructive" className="grid gap-2">
    <p>{error}</p>
    <Button type="button" variant="outline" className="justify-self-start"
      onClick={() => { setError(""); setRevision(value => value + 1); }}>다시 시도</Button>
  </Alert>;
  if (!data) return <p role="status">업무 집계를 불러오고 있어요.</p>;
  return <div className="min-w-0 divide-y divide-border">
    <p className="rounded-t-xl bg-muted px-3 py-2 text-t7 font-medium tabular-nums text-body" role="status">{data.period_start} ~ {data.period_end} · {data.rows.length}명</p>
    {!data.rows.length && <EmptyList icon={UsersRound} message="집계할 사용자가 없어요." />}
    {data.rows.map(row => <article key={row.user_id} className="grid min-w-0 items-center gap-x-6 gap-y-3 px-3 py-4 lg:grid-cols-[minmax(0,1fr)_2fr]">
      <div className="grid min-w-0 gap-1">
        <a href={"/admin/users/" + encodeURIComponent(row.user_id) + "?" + query}
          className="w-fit max-w-full font-semibold text-accent-foreground underline underline-offset-2 [overflow-wrap:anywhere]">{row.display_name}</a>
        <Badge variant="outline" className="text-body">{row.role === "root" ? "최고 관리자" : row.role === "admin" ? "관리자" : "사용자"}</Badge>
      </div>
      <dl className="m-0 grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 text-t7 sm:grid-cols-4">
        <div><dt className="text-body">업무</dt><dd className="mt-0.5 text-t6 font-semibold tabular-nums">{row.summaries}</dd></div>
        <div><dt className="text-body">이슈 생성 / 해결</dt><dd className="mt-0.5 text-t6 font-semibold tabular-nums">{row.issues_opened} / {row.issues_resolved}</dd></div>
        <div><dt className="text-body">목표 등록 / 달성</dt><dd className="mt-0.5 text-t6 font-semibold tabular-nums">{row.goals_set} / {row.goals_achieved}</dd></div>
        <div><dt className="text-body">최근 활동</dt><dd className="mt-0.5 tabular-nums">{row.last_active_at ? fmtDateTime(row.last_active_at) : "없음"}</dd></div>
      </dl>
    </article>)}
  </div>;
}
