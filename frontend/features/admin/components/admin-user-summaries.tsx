import { fmtDateTime } from "@/lib/date/format-date-time";
import { AdminRecordRow, AdminRecords, type AdminRecordProps } from "@/features/admin/components/admin-records";

interface Summary {
  id: string;
  work_date: string;
  title: string | null;
  summary: string;
  source: string;
  created_at: string;
}

const sources: Record<string, string> = { claude_code: "Claude Code", manual: "직접 입력" };

export default function AdminUserSummaries(props: AdminRecordProps) {
  return <AdminRecords<Summary> {...props} endpoint="summaries" heading="업무 (한 일)" groups={[{ label: "업무 목록" }]}
    renderItem={item => <AdminRecordRow title={item.title || "(제목 없음)"} meta={<>
      <time dateTime={item.work_date}>{item.work_date}</time>
      <span>{sources[item.source] ?? item.source}</span>
      <span>등록 {fmtDateTime(item.created_at)}</span>
    </>}>
      <p>{item.summary}</p>
    </AdminRecordRow>} />;
}
