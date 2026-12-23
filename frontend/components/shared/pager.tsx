import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from "@/components/ui/pagination";

// 번호 페이지네이션. totalPages를 알면 1·2·3 번호, 모르면(서버 미제공) prev/next만.
export default function Pager({
  page,
  totalPages,
  hasNext = false,
  onChange,
}: {
  page: number;
  totalPages: number | null;
  hasNext?: boolean;
  onChange: (p: number) => void;
}) {
  const known = !!totalPages && totalPages > 0;
  if (known && totalPages! <= 1) return null;
  if (!known && page <= 1 && !hasNext) return null;

  const cell = (label: string, p: number, { disabled, active }: { disabled?: boolean; active?: boolean } = {}) => (
    <PaginationItem key={label + "-" + p}>
      <Button
        type="button"
        variant={active ? "secondary" : "outline"}
        aria-label={label === "‹" ? "이전 페이지" : label === "›" ? "다음 페이지" : label + " 페이지"}
        aria-current={active ? "page" : undefined}
        disabled={disabled}
        onClick={() => { if (!active) onChange(p); }}
      >
        {label === "‹" ? <ChevronLeft aria-hidden /> : label === "›" ? <ChevronRight aria-hidden /> : label}
      </Button>
    </PaginationItem>
  );

  const nodes: React.ReactNode[] = [];
  nodes.push(cell("‹", Math.max(1, page - 1), { disabled: page <= 1 }));

  if (known) {
    const tp = totalPages!;
    const win = 2;
    const start = Math.max(1, page - win);
    const end = Math.min(tp, page + win);
    if (start > 1) {
      nodes.push(cell("1", 1, { active: page === 1 }));
      if (start > 2) nodes.push(<PaginationItem key="l…" aria-hidden="true"><PaginationEllipsis /></PaginationItem>);
    }
    for (let i = start; i <= end; i++) nodes.push(cell(String(i), i, { active: i === page }));
    if (end < tp) {
      if (end < tp - 1) nodes.push(<PaginationItem key="r…" aria-hidden="true"><PaginationEllipsis /></PaginationItem>);
      nodes.push(cell(String(tp), tp, { active: page === tp }));
    }
    nodes.push(cell("›", Math.min(tp, page + 1), { disabled: page >= tp }));
  } else {
    nodes.push(cell(String(page), page, { active: true }));
    nodes.push(cell("›", page + 1, { disabled: !hasNext }));
  }

  return <Pagination aria-label="페이지 이동" className="wm-settings mt-3">
    <PaginationContent className="flex-wrap justify-center gap-2">{nodes}</PaginationContent>
  </Pagination>;
}
