import { EmptyList } from "@/components/shared/list-state";
import { workKinds } from "@/features/workspace/lib/record";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useRef, useState, type ReactNode } from "react";
import { Bell, ChartColumn } from "lucide-react";
import { workspaceHref } from "@/lib/workspace-item";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert } from "@/components/ui/alert";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { WorkspaceSearch } from "@/features/workspace/components/workspace-search";

type Kind = keyof typeof workKinds;
type Counts = { total: number; completed: number };
type OverviewResult = Counts & { unread: number; by_kind: Record<Kind, Counts> };
type Notice = {
  id: string; title: string; body: string | null; created_at: string; read: boolean;
  kind: Exclude<Kind, "task">; record_id: string; record_title: string;
};
const dates = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

const icons = { "업무 통계": ChartColumn, "공간 알림": Bell };

function Panel({ title, children }: { title: keyof typeof icons; children: ReactNode }) {
  const Icon = icons[title];
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <Button ref={trigger} type="button" variant="ghost" aria-expanded={open} aria-haspopup="dialog"
      aria-label={title + " 열기"} title={title} className="size-10 gap-2 px-0 lg:w-auto lg:px-3"
      onClick={() => setOpen(true)}>
      <Icon size={16} aria-hidden="true" />
      <span className="hidden lg:inline">{title}</span>
    </Button>
    {open && <WorkspaceDialog title={title} close={() => setOpen(false)} returnTo={trigger}>{children}</WorkspaceDialog>}
  </>;
}

function useFresh<T>(path: string) {
  return useQuery({
    queryKey: [path], gcTime: 0, staleTime: 0, refetchOnMount: "always",
    retry: false, queryFn: ({ signal }) => api<T>(path, { signal, cache: "no-store" }),
  });
}

function Result<T>({ query, children }: { query: ReturnType<typeof useFresh<T>>; children: (value: T) => ReactNode }) {
  if (query.isFetching || query.isPending) return <p role="status" className="text-st11 text-body">불러오는 중이에요.</p>;
  if (query.isError) return <Alert variant="destructive" className="grid gap-2">
    정보를 불러오지 못했어요.
    <Button type="button" variant="outline" className="justify-self-start" onClick={() => void query.refetch()}>다시 시도</Button>
  </Alert>;
  return <>{children(query.data)}</>;
}

function Overview({ base }: { base: string }) {
  const query = useFresh<OverviewResult>(base + "/overview");
  return <div className="grid gap-3">
    <p className="text-st11 text-body">내가 볼 수 있는 업무의 전체 기간 현황이에요.</p>
    <Button type="button" variant="outline" className="justify-self-start" disabled={query.isFetching}
      onClick={() => void query.refetch()}>업무 통계 새로고침</Button>
    <Result<OverviewResult> query={query}>{({ total, completed, unread, by_kind }) => <>
      <p role="status" className="text-st11 font-semibold">전체 {total}건 · 완료 {completed}건 · 읽지 않은 알림 {unread}건</p>
      <dl className="m-0 grid gap-2">
        {(Object.keys(workKinds) as Kind[]).map((kind) => <div key={kind} className="flex flex-wrap justify-between gap-x-3 border-t pt-2 text-st11">
          <dt>{workKinds[kind]}</dt><dd className="m-0 tabular-nums">{by_kind[kind].total}건 · 완료 {by_kind[kind].completed}건</dd>
        </div>)}
      </dl>
    </>}</Result>
  </div>;
}

type NoticeChannels = { in_app: boolean; email: boolean; webhook: boolean };
type NoticePreferences = NoticeChannels & { email_available: boolean; webhook_available: boolean };

function PreferenceSettings({ base }: { base: string }) {
  const path = base + "/notification-preferences";
  const query = useFresh<NoticePreferences>(path);
  const client = useQueryClient();
  const [draft, setDraft] = useState<NoticeChannels | null>(null);
  const save = useMutation({
    mutationFn: (channels: NoticeChannels) => api<NoticePreferences>(path, {
      method: "PUT", body: JSON.stringify(channels),
    }),
    onSuccess: async (settings) => {
      await client.cancelQueries({ queryKey: [path], exact: true });
      client.setQueryData([path], settings);
      setDraft(null);
    },
    onError: async () => {
      setDraft(null);
      await query.refetch();
    },
  });
  return <div className="grid min-w-0 gap-2 border-t pt-2">
    {save.isError && <Alert variant="destructive">알림 수신 설정을 저장하지 못했어요. 다시 시도해 주세요.</Alert>}
    {save.isSuccess && <p role="status" className="text-st11 text-body">알림 수신 설정을 저장했어요.</p>}
    <Result<NoticePreferences> query={query}>{(settings) => {
      const fields = [
        { key: "in_app", label: "인앱 알림", available: true },
        { key: "email", label: "이메일 알림", available: settings.email_available },
        { key: "webhook", label: "Webhook 알림", available: settings.webhook_available },
      ] as const;
      const previous = {
        in_app: settings.in_app,
        email: settings.email_available && settings.email,
        webhook: settings.webhook_available && settings.webhook,
      };
      const channels = draft ?? previous;
      const update = { in_app: channels.in_app, email: settings.email_available && channels.email,
        webhook: settings.webhook_available && channels.webhook };
      const changed = fields.some(({ key }) => update[key] !== previous[key]);
      return <form className="grid min-w-0 gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (changed && !save.isPending) save.mutate(update);
      }}>
        <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0" disabled={save.isPending}>
          <legend className="mb-2 text-st11 font-semibold">이 공간의 내 알림 수신 설정</legend>
          <p className="text-st11 text-body">이 설정은 앞으로 받을 공간 협업 알림에 적용돼요.</p>
          <p className="text-st11 text-body">이메일은 내 계정에서 확인한 이메일 주소로, Webhook은 설치에서 공유하는 주소로 보내요. 외부로는 새 알림이 있다는 사실만 보내며 업무 내용은 포함하지 않아요.</p>
          {fields.map(({ key, label, available }) => <Label key={key}
            className="flex min-h-11 items-center gap-2 text-st11">
            <Checkbox className="size-4 shrink-0" checked={update[key]} disabled={!available}
              onCheckedChange={(event) => {
                save.reset();
                setDraft({ ...update, [key]: (event === true) });
              }} />
            <span>{label}{!available && <span className="text-body"> · 사용 불가</span>}</span>
          </Label>)}
        </fieldset>
        <Button type="submit" className="justify-self-start" disabled={!changed || save.isPending}>
          {save.isPending ? "저장 중…" : "알림 설정 저장"}
        </Button>
      </form>;
    }}</Result>
  </div>;
}

export function Inbox({ base, workspaceId, readOnly, refreshRecords }: { base: string; workspaceId: string; readOnly: boolean; refreshRecords: () => Promise<void> }) {
  const path = base + "/inbox";
  const [unreadOnly, setUnreadOnly] = useState(false);
  const query = useFresh<Notice[]>(path);
  const mark = useMutation({
    mutationFn: (notice: Notice) => api<void>(
      base + "/records/" + notice.record_id + "/notifications/" + notice.id + "/read?" + new URLSearchParams({ kind: notice.kind }),
      { method: "PATCH" },
    ),
    onSuccess: async () => { await Promise.all([query.refetch(), refreshRecords()]); },
    // A grant can be revoked while the panel is open.
    onError: () => query.refetch(),
  });
  return <Tabs defaultValue="inbox" className="min-w-0 flex-1 gap-4">
    <TabsList variant="line" aria-label="공간 알림 메뉴">
      <TabsTrigger value="inbox">알림 목록</TabsTrigger>
      <TabsTrigger value="preferences">알림 수신 설정</TabsTrigger>
    </TabsList>
    <TabsContent value="inbox" className="flex min-w-0 flex-col gap-2">
      <p className="text-st11 text-body">현재 볼 수 있는 기록의 내 알림을 최대 50건 표시해요.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={query.isFetching}
          onClick={() => void query.refetch()}>알림 새로고침</Button>
        <Button type="button" variant={unreadOnly ? "secondary" : "outline"} aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly(!unreadOnly)}>읽지 않은 알림만</Button>
      </div>
      {mark.isError && <Alert variant="destructive">읽음 처리하지 못했어요. 접근 권한과 연결 상태를 확인해 주세요.</Alert>}
      <Result<Notice[]> query={query}>{(alerts) => {
        const visible = unreadOnly ? alerts.filter((notice) => !notice.read) : alerts;
        return visible.length ? (
          <ul aria-label="공간 알림 목록" className="m-0 grid min-w-0 list-none gap-2 p-0">
            {visible.map((notice) => <li key={notice.id} className="grid min-w-0 gap-1 border-t pt-2 text-st11">
              <p className="break-words font-semibold">{notice.title}</p>
              <a className="break-words py-1 text-body underline underline-offset-4"
                href={workspaceHref(workspaceId, { kind: notice.kind, id: notice.record_id })}>{notice.record_title}</a>
              {notice.body && <p className="whitespace-pre-wrap break-words text-body">{notice.body}</p>}
              <p className="text-body">{notice.read ? "읽음" : "읽지 않음"} · <time dateTime={notice.created_at}>
                {dates.format(new Date(notice.created_at))}
              </time></p>
              {!readOnly && !notice.read && <Button type="button" variant="outline"
                aria-label={notice.title + " 읽음 처리"} disabled={mark.isPending}
                className="justify-self-start" onClick={() => mark.mutate(notice)}>읽음 처리</Button>}
            </li>)}
          </ul>
        ) : <EmptyList icon={Bell} message={unreadOnly ? "표시할 읽지 않은 알림이 없어요." : "표시할 알림이 없어요."} />;
      }}</Result>
    </TabsContent>
    <TabsContent value="preferences"><PreferenceSettings base={base} /></TabsContent>
  </Tabs>;
}

export default function WorkspaceInsights({ base, workspaceId, workspaceName, readOnly, refreshRecords, visit }: {
  visit: (href: string) => void;
  base: string; workspaceId: string; workspaceName: string; readOnly: boolean; refreshRecords: () => Promise<void>;
}) {
  return <section aria-label="공간 검색과 현황" className="ml-auto flex shrink-0 items-center sm:gap-1 lg:gap-2">
    <WorkspaceSearch visit={visit} base={base} workspaceId={workspaceId} workspaceName={workspaceName} />
    <Panel title="업무 통계"><Overview base={base} /></Panel>
    <Panel title="공간 알림"><Inbox base={base} workspaceId={workspaceId} readOnly={readOnly} refreshRecords={refreshRecords} /></Panel>
  </section>;
}
