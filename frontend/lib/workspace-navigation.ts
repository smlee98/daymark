export function legacyTabHref(tab: string, space?: string) {
  const params = new URLSearchParams({ tab });
  if (space) params.set("space", space);
  return "/dashboard?" + params;
}

export function returnWorkspace(params: DetailParams) {
  const spaces = params.getAll("space");
  return spaces.length === 1 && isRecordUuid(spaces[0]) ? spaces[0] : undefined;
}

export const INSTALLATION_NAV = [
  { key: "users", label: "사용자 관리" },
  { key: "dashboard", label: "계정별 집계" },
  { key: "reports", label: "계정 보고서" },
  { key: "audit", label: "감사 로그" },
  { key: "settings", label: "설정" },
  { key: "mcp", label: "MCP 관리" },
] as const;

export const accountTabs = {
  summaries: "journal", collab: "journal", workspace: "calendar", issues: "issues", goals: "goals",
  notifications: "inbox", scm: "scm", scmmanage: "scm", guide: "guide",
} as const;
export type AccountTab = keyof typeof accountTabs;
export function movedInstallationTab(tab: string) {
  return Object.hasOwn(accountTabs, tab);
}

export const legacyRecordKinds = { summaries: "summary", issues: "issue", goals: "goal" } as const;
export type LegacyRecordTab = keyof typeof legacyRecordKinds;
type DetailParams = Pick<URLSearchParams, "getAll">;

export function legacyRecordTab(tab: string): tab is LegacyRecordTab {
  return Object.hasOwn(legacyRecordKinds, tab);
}

export function isRecordUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function legacyRecordSelector(params: DetailParams) {
  const ids = [...params.getAll("id"), ...params.getAll("item_id")];
  if (!ids.length) return undefined;
  return ids.length === 1 && isRecordUuid(ids[0]) ? ids[0].toLowerCase() : null;
}

export function legacyDashboardHref(tab: string, source?: DetailParams) {
  const params = new URLSearchParams({ tab });
  const space = source && returnWorkspace(source);
  if (space) params.set("space", space);
  if (source && legacyRecordTab(tab)) {
    for (const key of ["id", "item_id"]) {
      source.getAll(key).forEach((value) => params.append(key, value));
    }
  }
  return "/dashboard?" + params.toString();
}
