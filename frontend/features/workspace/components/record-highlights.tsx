import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

import { PanelScroll } from "@/components/layout/page-scroll";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import type { RecordItem } from "@/features/workspace/lib/record";
import { viewHref, type WorkView } from "@/features/workspace/lib/work-navigation";
import { workspaceHref } from "@/lib/workspace-item";

function Highlights({ title, href, children }: { title: string; href: string; children: ReactNode }) {
  return <section aria-label={title} className="wm-panel grid min-w-0 gap-2 border-t pt-4 first:border-t-0 first:pt-0">
    <h2 className="text-t5 font-semibold">
      <a className="flex min-h-9 items-center justify-between gap-2 no-underline hover:text-accent-foreground" href={href}>
        {title}<ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </a>
    </h2>
    <PanelScroll>{children}</PanelScroll>
  </section>;
}

export function RecordHighlights({ records, workspaceId, personal = true }: { records: RecordItem[]; workspaceId: string; personal?: boolean }) {
  // The API returns newest first. A journal's work date may have been backdated.
  const recent = records.filter(item => item.kind === "summary");
  const issues = records.filter(item => item.kind === "issue" && (item.status === "open" || item.status === "in_progress"));
  const goals = records.filter(item => item.kind === "goal" && (item.status === "active" || item.status === "achieved"));
  const achieved = goals.filter(item => item.status === "achieved").length;
  const percent = goals.length ? Math.round(100 * achieved / goals.length) : 0;
  const href = (view: WorkView) => viewHref(workspaceId, view);

  function list(items: RecordItem[], message: string) {
    if (!items.length) return <Empty className="p-3"><EmptyDescription>{message}</EmptyDescription></Empty>;
    return <ul className="min-w-0 divide-y divide-border">
      {items.map(item => <li key={item.id}>
        <div className="flex min-w-0 items-baseline gap-2 text-st11">
          <a href={workspaceHref(workspaceId, item)}
            className="min-h-10 min-w-0 flex-1 break-keep rounded-sm py-2 font-medium leading-relaxed text-foreground no-underline [overflow-wrap:anywhere] hover:text-accent-foreground">
            {item.title || "제목 없는 기록"}
          </a>
          {item.kind === "issue" && <span className="shrink-0 text-t7 text-muted-foreground">
            {item.status === "in_progress" ? "진행 중" : "미해결"}
          </span>}
          {item.kind !== "issue" && item.date && <time className="shrink-0 text-t7 text-muted-foreground tabular-nums" dateTime={item.date}>
            {Number(item.date.slice(5, 7))}월 {Number(item.date.slice(8))}일
          </time>}
          {!personal && !item.mine && <span className="shrink-0 text-t7 text-muted-foreground">공유</span>}
        </div>
      </li>)}
    </ul>;
  }

  return <div className="wm-highlights grid min-w-0 content-start gap-6">
    <Highlights title="진행 중인 이슈" href={href("issues")}>
      {list(issues, "진행 중인 이슈가 없어요.")}
    </Highlights>
    <Highlights title="목표 달성 현황" href={href("goals")}>
      {goals.length ? <>
        <div className="flex items-baseline justify-between gap-2 tabular-nums">
          <span className="text-st11 text-body"><strong className="font-semibold text-foreground">{achieved}건 달성</strong> / 전체 {goals.length}건</span>
          <span className="text-st11 text-body">{percent}%</span>
        </div>
        <Progress value={percent} aria-label="목표 달성률" aria-valuenow={percent} className="mb-1 h-1.5" />
        {list(goals.filter(item => item.status === "active"), "모든 목표를 달성했어요.")}
      </> : list([], "아직 등록한 목표가 없어요.")}
    </Highlights>
    <Highlights title="최근 업무일지" href={href("journal")}>
      {list(recent.slice(0, 10), "아직 작성한 업무일지가 없어요.")}
    </Highlights>
  </div>;
}
