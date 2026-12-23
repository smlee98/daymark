import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ListTodo } from "lucide-react";
import { EmptyList } from "@/components/shared/list-state";
import { workspaceHref } from "@/lib/workspace-item";
import { TaskState } from "@/features/task/components/task-properties";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { columns, type Sort } from "@/features/task/hooks/use-task-views";
import { taskStatuses, priorities } from "@/features/task/lib/task";
import { scopes } from "@/features/workspace/hooks/use-workspace-visibility";
import type { Task } from "@/features/task/lib/task";

const collator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
const statusOrder = Object.keys(taskStatuses);
const priorityOrder = Object.keys(priorities);

function compare(a: Task, b: Task, { column, descending }: Sort) {
  const left = a[column], right = b[column];
  // Empty dates always go last, regardless of direction.
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  let difference: number;
  switch (column) {
    case "status": difference = statusOrder.indexOf(left) - statusOrder.indexOf(right); break;
    case "priority": difference = priorityOrder.indexOf(left) - priorityOrder.indexOf(right); break;
    case "visibility": difference = collator.compare(scopes[a.visibility], scopes[b.visibility]); break;
    default: difference = collator.compare(left, right);
  }
  return descending ? -difference : difference;
}

export default function TaskTable({ tasks, workspaceId, sort, onSort, editor }: {
  tasks: Task[]; workspaceId: string; sort: Sort | null; onSort: (sort: Sort) => void;
  editor: (task: Task) => ReactNode;
}) {
  const rows = sort ? [...tasks].sort((a, b) => compare(a, b, sort)) : tasks;
  return <>
    <p className="text-t7 text-muted-foreground @min-[47rem]:hidden">표를 좌우로 밀어 날짜와 공개 범위를 확인할 수 있어요.</p>
    <div tabIndex={0} role="region" aria-label="할 일 표 가로 스크롤" className="min-w-0 overflow-x-auto border-y [&>[data-slot=table-container]]:overflow-visible focus-visible:outline-2 focus-visible:outline-ring">
      <Table className="w-full min-w-[46rem] table-fixed border-separate border-spacing-0 text-left text-t7" aria-label="할 일 테이블">
        <colgroup>
          <col className="w-44 @min-[48rem]:w-auto" />
          <col className="w-24" />
          <col className="w-30" />
          <col className="w-28" />
          <col className="w-28" />
          <col className="w-30" />
        </colgroup>
        <TableHeader className="bg-muted/70">
          <TableRow>
            {(Object.keys(columns) as (keyof typeof columns)[]).map(column => {
              const active = sort?.column === column;
              const Icon = !active ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp;
              return <TableHead key={column} scope="col" className="border-b py-1"
                aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}>
                <Button type="button" variant="ghost" size="sm"
                  className={active ? "whitespace-nowrap bg-accent text-accent-foreground hover:text-accent-foreground" : "whitespace-nowrap text-muted-foreground"}
                  aria-label={columns[column] + " 정렬"} onClick={() => onSort({ column, descending: active && !sort.descending })}>
                  {columns[column]}<Icon size={14} aria-hidden />
                </Button>
              </TableHead>;
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(task => (
            <TableRow key={task.id} className="group focus-within:bg-muted/50 [&>*]:border-b [&>*]:px-4 [&>*]:py-2 last:[&>*]:border-b-0">
              <TableHead scope="row" className="text-t6 font-semibold whitespace-normal">
                <div className="flex items-center justify-between gap-2">
                  <a className="min-w-0 break-keep [overflow-wrap:anywhere] text-inherit underline-offset-4 hover:text-accent-foreground hover:underline focus-visible:underline"
                    href={workspaceHref(workspaceId, { kind: "task", id: task.id })}>{task.title}</a>
                  {editor(task)}
                </div>
              </TableHead>
              <TableCell><TaskState status={task.status} /></TableCell>
              <TableCell className={task.priority === "high" ? "font-semibold" : "text-body"}>{priorities[task.priority]}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">{task.start_date ?? "미정"}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">{task.due_date ?? "미정"}</TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">{scopes[task.visibility]}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
    {!rows.length && <EmptyList icon={ListTodo} message="조건에 맞는 할 일이 없어요." />}
  </>;
}
