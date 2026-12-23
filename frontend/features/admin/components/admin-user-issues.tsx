import { fmtDateTime } from "@/lib/date/format-date-time";
import { AdminRecordRow, AdminRecords, type AdminRecordProps } from "@/features/admin/components/admin-records";

interface Issue {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  resolution: string | null;
  created_at: string;
  resolved_at: string | null;
}

const statusLabels: Record<string, string> = { open: "열림", in_progress: "진행중", resolved: "해결됨", closed: "종료" };
const priorities: Record<string, string> = { low: "낮음", medium: "보통", high: "높음", critical: "긴급" };

export default function AdminUserIssues(props: AdminRecordProps) {
  return <AdminRecords<Issue> {...props} endpoint="issues" heading="핵심 이슈" orderedAscending
    groups={[{ label: "미해결", query: "open,in_progress" }, { label: "해결됨", query: "resolved,closed" }]}
    renderItem={issue => <AdminRecordRow title={issue.title} meta={<>
      <span>{statusLabels[issue.status] ?? issue.status}</span>
      <span>우선순위 {priorities[issue.priority] ?? issue.priority}</span>
      <span>등록 {fmtDateTime(issue.created_at)}</span>
      {issue.resolved_at && <span>해결 {fmtDateTime(issue.resolved_at)}</span>}
    </>}>
      {issue.description || issue.resolution ? <>
        {issue.description && <p>{issue.description}</p>}
        {issue.resolution && <p>해결: {issue.resolution}</p>}
      </> : null}
    </AdminRecordRow>} />;
}
