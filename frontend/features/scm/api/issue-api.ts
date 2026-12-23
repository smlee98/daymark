import { api, type ApiError } from "@/lib/api";

export interface Repo {
  project_id: string;
  path: string | null;
  name: string | null;
  favorite: boolean;
}
export interface Issue {
  id: number;
  iid: number;
  project_id: number;
  title: string;
  state: string;
  labels: string[];
  milestone: string | null;
  author: string | null;
  assignees: string[];
  web_url: string;
  references: string | null;
  description: string | null;
  assignee_ids: number[];
  assignee_names?: string[];
  milestone_id?: number | null;
  due_date?: string | null;
  created_at: string;
  updated_at: string;
}
export interface Member {
  id: number;
  username: string;
  name: string | null;
}

export interface Note {
  id: number;
  author: string | null;
  body: string | null;
  system: boolean;
  created_at: string;
}

export type MilestoneOption = { id: number; title: string };
type Draft = {
  title: string;
  description?: string;
  labels?: string;
  assignee_ids: number[];
  milestone_id?: number;
  due_date?: string;
};

const issuesPath = "/me/scm/issues";

function issuePath(issue: Issue) {
  return issuesPath + "/" + issue.project_id + "/" + issue.iid;
}

export function getScmCredential(signal: AbortSignal) {
  return api<{ configured: boolean; connected: boolean; valid: boolean }>("/me/scm/credential", { signal });
}

export function listIssueRepos(signal: AbortSignal) {
  return api<{ items: Repo[] }>("/me/scm/repos", { signal });
}

export function listIssues(query: URLSearchParams, signal: AbortSignal) {
  return api<{ items: Issue[]; next_page: number | null; total_pages: number | null }>(issuesPath + "?" + query, { signal });
}

export function getIssue(issue: Issue, signal: AbortSignal) {
  return api<Issue>(issuePath(issue), { signal });
}

export function listIssueNotes(issue: Issue, signal?: AbortSignal) {
  return api<{ items: Note[] }>(issuePath(issue) + "/notes", { signal });
}

// Some providers intermittently fail to load notes. Keep the issue readable,
// but propagate authorization failures so the caller invalidates selection.
export function listOptionalIssueNotes(issue: Issue, signal: AbortSignal) {
  return listIssueNotes(issue, signal).catch((error: ApiError) => {
    if ([401, 403, 404].includes(error.status)) throw error;
    return { items: [] };
  });
}

export function listIssueMembers(query: URLSearchParams, signal: AbortSignal) {
  return api<{ items: Member[] }>("/me/scm/members?" + query, { signal });
}

export function listIssueMilestones(query: URLSearchParams, signal: AbortSignal) {
  return api<{ items: MilestoneOption[] }>("/me/scm/milestones?" + query, { signal });
}

export function createScmIssue(draft: Draft & { project_id: string }) {
  return api<Issue>(issuesPath, { method: "POST", body: JSON.stringify(draft) });
}

export function changeIssueState(issue: Issue, action: "close" | "reopen") {
  return api(issuePath(issue) + "/state", { method: "POST", body: JSON.stringify({ action }) });
}

export function updateIssue(issue: Issue, draft: Draft) {
  return api(issuePath(issue), { method: "PUT", body: JSON.stringify(draft) });
}

export function createIssueNote(issue: Issue, body: string) {
  return api(issuePath(issue) + "/notes", { method: "POST", body: JSON.stringify({ body }) });
}
