import { workspaceHref } from "@/lib/workspace-item";
import { workKinds, recordKey } from "@/features/workspace/lib/record";
import type { WorkRef } from "@/features/workspace/lib/work-relations";

export function RelatedRecords({ items, label, workspaceId }: { items: WorkRef[]; label: string; workspaceId?: string }) {
  return <ul aria-label={label} className="m-0 grid list-none gap-1 p-0 text-st11 text-body">
    {items.map((item) => <li className="break-words" key={recordKey(item)}>
      {workspaceId ? <a href={workspaceHref(workspaceId, item)} className="font-medium text-body underline underline-offset-4">
        {workKinds[item.kind]}: {item.title || "제목 없는 기록"}
      </a> : <><span className="font-medium">{workKinds[item.kind]}:</span> {item.title || "제목 없는 기록"}</>}
    </li>)}
  </ul>;
}
