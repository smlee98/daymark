import { fmtDateTime } from "@/lib/date/format-date-time";
import { AdminRecordRow, AdminRecords, type AdminRecordProps } from "@/features/admin/components/admin-records";

interface Goal {
  id: string;
  title: string;
  description: string | null;
  target_date: string | null;
  status: string;
  created_at: string;
  achieved_at: string | null;
}

const statusLabels: Record<string, string> = { active: "진행", achieved: "달성", dropped: "중단" };

export default function AdminUserGoals(props: AdminRecordProps) {
  return <AdminRecords<Goal> {...props} endpoint="goals" heading="목표" orderedAscending
    groups={[{ label: "진행 중", query: "active" }, { label: "완료", query: "achieved,dropped" }]}
    renderItem={goal => <AdminRecordRow title={goal.title} meta={<>
      <span>{statusLabels[goal.status] ?? goal.status}</span>
      <span>등록 {fmtDateTime(goal.created_at)}</span>
      {goal.achieved_at && <span>달성 {fmtDateTime(goal.achieved_at)}</span>}
      {goal.target_date && <span>목표일 {goal.target_date}</span>}
    </>}>
      {goal.description && <p>{goal.description}</p>}
    </AdminRecordRow>} />;
}
