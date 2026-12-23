import { EmptyList } from "@/components/shared/list-state";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Issue } from "@/features/scm/api/issue-api";
import { fmtDateTime } from "@/lib/date/format-date-time";

const STATE_LABEL: Record<string, string> = { opened: "열림", closed: "닫힘" };

export function issueStateLabel(state: string) {
  return STATE_LABEL[state] ?? state;
}

export default function IssueList({ loading, hasError, issues, selectedId, totalPages, page, nextPage,
  busy, creating, onSelect, onPage }: {
  loading: boolean; hasError: boolean; issues: Issue[]; selectedId?: number;
  totalPages: number | null; page: number; nextPage: number | null; busy: boolean; creating: boolean;
  onSelect: (issue: Issue) => void; onPage: (page: number) => void;
}) {
  return <section aria-label="Git 이슈 목록" className="grid min-w-0 content-start gap-3 border-t pt-3">
    <h3 className="text-t5 font-semibold">이슈 목록</h3>
    {loading ? <p role="status" className="text-st11">불러오는 중…</p> : <>
      {issues.length > 0 ? <p className="text-st11 text-body">이슈 {issues.length}건{totalPages ? " · " + page + "/" + totalPages + "쪽" : ""}</p>
        : !hasError && <EmptyList icon={ListChecks} message="이슈가 없어요." />}
      {issues.map(it => <Button key={it.id} type="button" disabled={busy || creating} variant={selectedId === it.id ? "secondary" : "outline"}
        aria-label={it.title} aria-pressed={selectedId === it.id}
        className="h-auto min-h-12 w-full min-w-0 justify-start whitespace-normal p-3 text-left"
        onClick={() => onSelect(it)}>
        <span className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
          <span className="text-st11 text-body">{issueStateLabel(it.state)} {it.references}</span>
          <span>{it.title}</span>
          <span className="text-st11 font-normal text-body">{it.assignees.length > 0 && "담당 " + it.assignees.join(", ") + " · "}
            {it.milestone && "마일스톤 " + it.milestone + " · "}갱신 {fmtDateTime(it.updated_at)}</span>
        </span>
      </Button>)}
      {(page > 1 || nextPage !== null) && <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" type="button" disabled={busy || page <= 1}
          onClick={() => onPage(page - 1)}>이전 페이지</Button>
        <Button variant="outline" size="sm" type="button" disabled={busy || nextPage === null}
          onClick={() => { if (nextPage !== null) { onPage(nextPage); } }}>다음 페이지</Button>
      </div>}
    </>}
  </section>;
}
