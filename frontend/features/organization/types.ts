

export type Member = { user_id: string; name: string; role: string };

export const roleNames: Record<string, string> = {
  owner: "소유자", admin: "관리자", manager: "매니저", member: "구성원", guest: "게스트",
};
export const organizationDateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

export const projectStatuses = { planned: "예정", active: "진행 중", completed: "완료" };
export type Project = {
  id: string; name: string; description: string | null; status: keyof typeof projectStatuses;
  start_date: string | null; due_date: string | null; user_ids: string[];
};
