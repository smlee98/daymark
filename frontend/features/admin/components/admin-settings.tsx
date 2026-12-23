import { useConfirmation } from "@/components/shared/confirmation";
import { Choice, FieldSelect } from "@/components/shared/field-select";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";

import { EmptyList } from "@/components/shared/list-state";
import { FileText, GitBranch, Pencil, Webhook as WebhookIcon } from "lucide-react";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { SuccessNotice } from "@/components/shared/success-notice";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { refreshFeatures, useFeatures } from "@/hooks/use-features";
import { reportProvider, reportSchedule, type ReportOptions } from "@/features/admin/components/admin-reports";

interface ScmSettings { scm_type?: string | null; scm_base_url: string | null }
interface Webhook { configured: boolean; secret: string | null; url: string | null }
interface Models { models: string[]; default_model: string | null }
interface Settings { report_prompt: string; report_prompt_is_default: boolean; report_options?: ReportOptions }

function Retry({ message, retry }: { message: string; retry: () => void }) {
  return (
    <Alert variant="destructive" className="flex flex-wrap items-center justify-between gap-2">
      <span>{message}</span>
      <Button variant="outline" size="sm" onClick={retry}>다시 시도</Button>
    </Alert>
  );
}

// A failed provider must not prevent another form loading or reset its draft.
function Section<T>({ title, description, path, failure, children, compact = false }: {
  compact?: boolean;
  title: string;
  description: string;
  path: string;
  failure: string;
  children: (data: T) => ReactNode;
}) {
  const query = useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
  });
  return (
    <section aria-label={title} className={compact
      ? "mt-3 grid min-w-0 gap-4 border-t pt-5"
      : "grid min-w-0 gap-4 border-t py-6 @3xl:grid-cols-[13rem_minmax(0,1fr)] @3xl:gap-8"}>
      <div>
        {compact
          ? <h4 className="text-t6 font-semibold">{title}</h4>
          : <h3 className="text-t5 font-semibold">{title}</h3>}
        <p className="mt-1 text-st11 text-body">{description}</p>
      </div>
      <div className="grid min-w-0 content-start gap-3">
        {query.isFetching ? <div role="status" className="grid gap-2">
          <span className="sr-only">불러오는 중…</span>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-full max-w-sm" />
        </div>
          : query.isError ? <Retry message={failure} retry={() => void query.refetch()} />
          : query.isSuccess ? children(query.data) : null}
      </div>
    </section>
  );
}

function useSave() {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<ReactNode>(null);
  async function save(action: () => Promise<void>, success: string) {
    if (pending) return;
    setPending(true);
    setFeedback(null);
    try {
      await action();
      setFeedback(<SuccessNotice>{success}</SuccessNotice>);
    } catch {
      setFeedback(<Alert variant="destructive">저장하지 못했어요. 입력값과 연결 상태를 확인하고 다시 시도해 주세요.</Alert>);
    } finally {
      setPending(false);
    }
  }
  return { pending, save, feedback, clear: () => setFeedback(null) };
}

const githubUrl = "https://github.com";
const providers = { gitlab: "GitLab", github: "GitHub" } as const;
type Provider = keyof typeof providers;
const selectedProvider = (provider: string | null | undefined): Provider => provider === "github" ? "github" : "gitlab";

function GitAddress({ initial, editable, webhook }: { initial: ScmSettings; editable: boolean; webhook?: ReactNode }) {
  const { ask, dialog } = useConfirmation();
  const [provider, setProvider] = useState<Provider>(selectedProvider(initial.scm_type));
  const [url, setUrl] = useState(initial.scm_type === "github" ? "" : initial.scm_base_url ?? "");
  const [saved, setSaved] = useState(initial);
  const { pending, save, feedback, clear } = useSave();
  const value = provider === "github" ? githubUrl : url.trim();
  const type = value ? provider : null;
  const previous = selectedProvider(saved.scm_type);
  const dirty = (saved.scm_base_url ?? "") !== value || (!!value && previous !== provider);
  const invalid = !!value && !isHttpUrl(value);
  const name = providers[provider];

  async function store(next: Provider | null, address: string | null) {
    await save(async () => {
      const result = await api<ScmSettings>("/admin/scm/settings", {
        method: "PUT", body: JSON.stringify({ scm_type: next, scm_base_url: address }),
      });
      setSaved(result);
      if (next !== "github") setUrl(result.scm_base_url ?? "");
      await refreshFeatures();
    }, next ? name + (next === "github" ? " 설정을 저장했어요." : " 주소를 저장했어요.") : name + " 연결을 해제했어요.");
  }
  return <>
    {dialog}
    <form className="grid min-w-0 gap-4" onSubmit={async (event) => {
      event.preventDefault();
      if (invalid || !editable || !dirty || pending) return;
      if (!value && !await ask(name + " 연결을 해제할까요? 기존 업무는 삭제되지 않아요.")) return;
      if (type && previous !== type && saved.scm_base_url &&
        !await ask("Git 공급자를 바꿀까요? 해당 공급자의 개인 토큰으로 연결해야 해요.")) return;
      void store(type, value || null);
    }}>
      <FieldGroup className="gap-4">
        <Field className="max-w-60">
          <FieldLabel htmlFor="git-provider">Git 공급자</FieldLabel>
          <FieldSelect id="git-provider" className="w-full" value={provider} disabled={!editable || pending}
          onValueChange={nextValue => { setProvider(nextValue as Provider); clear(); }}>
            <Choice value="gitlab">GitLab</Choice><Choice value="github">GitHub</Choice>
          </FieldSelect>
        </Field>
        <Field data-invalid={invalid || undefined} className="min-w-0">
          <FieldLabel htmlFor="git-address">{name} 주소</FieldLabel>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="git-address" type="url" placeholder="https://gitlab.example.com"
              value={provider === "github" ? githubUrl : url} className="min-w-0 flex-1 basis-60"
              aria-invalid={invalid} aria-describedby="git-help"
              readOnly={!editable || provider === "github"} disabled={pending}
              onChange={(event) => { setUrl(event.target.value); clear(); }} />
            {editable && <Button aria-label={name + (provider === "github" ? " 설정 저장" : " 주소 저장")} aria-busy={pending}
              disabled={pending || invalid || !dirty}>저장</Button>}
            {editable && provider === "github" && saved.scm_type === "github" && saved.scm_base_url &&
              <Button type="button" variant="outline" disabled={pending} onClick={async () => {
                if (await ask("GitHub 연결을 해제할까요? 기존 업무는 삭제되지 않아요.")) void store(null, null);
              }}>GitHub 설정 해제</Button>}
          </div>
          {invalid ? <FieldError id="git-help">http:// 또는 https://로 시작하는 서버 주소를 입력해 주세요.</FieldError>
            : <FieldDescription id="git-help">
            {provider === "github" ? "GitHub.com 저장소, 이슈, 댓글, 마일스톤을 읽을 수 있어요. 쓰기와 웹훅은 지원하지 않아요."
              : !editable ? "최고관리자만 주소를 변경할 수 있어요."
              : saved.scm_base_url && previous === "gitlab" ? "연결을 해제하려면 주소를 지우고 저장하세요." : "주소를 등록하면 구성원이 자신의 계정을 연결할 수 있어요."}
          </FieldDescription>}
        </Field>
      </FieldGroup>
      {feedback}
    </form>
    {provider === "gitlab" && previous === "gitlab" && saved.scm_base_url && webhook}
  </>;
}

function isHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password
      && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function WebhookForm({ initial, suggested }: { initial: Webhook; suggested: string }) {
  const { ask, dialog } = useConfirmation();
  const [open, setOpen] = useState(false);
  const [hook, setHook] = useState(initial);
  const [url, setUrl] = useState(initial.url || suggested);
  const [show, setShow] = useState(false);
  const { pending, save, feedback, clear } = useSave();
  const invalid = !!url.trim() && !isHttpUrl(url.trim());

  async function update(regenerate: boolean) {
    if (invalid || (regenerate && !await ask("시크릿을 재발급하면 기존 웹훅도 갱신해야 해요. 계속할까요?"))) return;
    void save(async () => {
      const next = await api<Webhook>("/admin/scm/webhook", {
        method: "POST", body: JSON.stringify({ regenerate, url: url.trim() }),
      });
      setHook(next);
      setUrl(next.url ?? "");
      setShow(false);
    }, regenerate ? "새 시크릿을 GitLab에도 등록해 주세요." : "웹훅 설정을 저장했어요.");
  }

  function close() {
    setOpen(false);
    setShow(false);
    setUrl(hook.url || suggested);
    clear();
  }

  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Badge variant={hook.configured ? "secondary" : "outline"}>{hook.configured ? "설정됨" : "미설정"}</Badge>
      <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <WebhookIcon aria-hidden />웹훅 설정
      </Button>
    </div>
    {open && <WorkspaceDialog title="GitLab 웹훅 설정" close={close} busy={pending}>
      {dialog}
      <div className="grid min-w-0 gap-3">
        <FieldGroup className="gap-4">
          <Field data-invalid={invalid || undefined}>
            <FieldLabel htmlFor="webhook-url">수신 URL</FieldLabel>
            <Input id="webhook-url" data-initial-focus type="url" placeholder="https://example.com/api/scm/webhook" value={url}
              aria-invalid={invalid} aria-describedby={invalid ? "webhook-url-error" : undefined}
              disabled={pending} onChange={(e) => { setUrl(e.target.value); clear(); }} />
            {invalid && <FieldError id="webhook-url-error">수신 URL을 확인해 주세요.</FieldError>}
          </Field>
          {hook.secret && <Field>
            <FieldLabel htmlFor="webhook-key">웹훅 시크릿</FieldLabel>
            <InputGroup className="min-h-10">
              <InputGroupInput id="webhook-key" readOnly type={show ? "text" : "password"} value={hook.secret} />
              <InputGroupAddon align="inline-end">
                <InputGroupButton type="button" aria-pressed={show} aria-controls="webhook-key"
                  onClick={() => setShow(!show)}>{show ? "숨기기" : "보기"}</InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>}
        </FieldGroup>
        <div className="flex flex-wrap gap-2">
          <Button aria-busy={pending} disabled={pending || invalid} onClick={() => void update(false)}>
            {hook.configured ? "수신 URL 저장" : "시크릿 생성 및 저장"}
          </Button>
          {hook.configured && <Button variant="secondary" disabled={pending || invalid} onClick={() => void update(true)}>시크릿 재발급</Button>}
        </div>
        {feedback}
      </div>
    </WorkspaceDialog>}
  </>;
}

function ModelForm({ initial }: { initial: Models }) {
  const [model, setModel] = useState(initial.default_model ?? "");
  const { pending, save, feedback, clear } = useSave();
  return (
    <Field>
      <FieldLabel htmlFor="report-model">보고서 모델</FieldLabel>
      <div className="flex flex-wrap items-center gap-2">
        <FieldSelect id="report-model" className="min-w-0 flex-1 basis-48" value={model} disabled={pending}
          onValueChange={nextValue => { setModel(nextValue); clear(); }}>
          <Choice value="">선택 안 함</Choice>
          {initial.default_model && !initial.models.includes(initial.default_model) &&
            <Choice value={initial.default_model} disabled>{initial.default_model} (목록에 없음)</Choice>}
          {initial.models.map((name) => <Choice key={name} value={name}>{name}</Choice>)}
        </FieldSelect>
        <Button disabled={pending} aria-busy={pending} onClick={() => void save(async () => {
          await api("/admin/settings", { method: "PUT", body: JSON.stringify({ default_model: model || null }) });
          await refreshFeatures();
        }, "보고서 모델을 저장했어요.")}>모델 저장</Button>
      </div>
      {feedback}
    </Field>
  );
}

function PromptForm({ initial }: { initial: Settings }) {
  const { ask, dialog } = useConfirmation();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(initial.report_prompt);
  const [prompt, setPrompt] = useState(initial.report_prompt);
  const [isDefault, setDefault] = useState(initial.report_prompt_is_default);
  const { pending, save, feedback, clear } = useSave();
  async function update(reset: boolean) {
    if (reset && !await ask("작성 지침을 기본값으로 되돌릴까요?")) return;
    void save(async () => {
      const data = await api<Settings>("/admin/settings", {
        method: "PUT", body: JSON.stringify({ report_prompt: reset ? "" : prompt }),
      });
      setSaved(data.report_prompt);
      setPrompt(data.report_prompt);
      setDefault(data.report_prompt_is_default);
    }, "다음 보고서부터 이 지침을 적용해요.");
  }
  function close() {
    setOpen(false);
    setPrompt(saved);
    clear();
  }
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
      <p className="text-st11 text-body">작성 지침 · {isDefault ? "기본값 사용 중" : "사용자 지정"}</p>
      <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Pencil aria-hidden />작성 지침 편집
      </Button>
    </div>
    {open && <WorkspaceDialog title="작성 지침 편집" close={close} busy={pending}>
      {dialog}
      <div className="grid min-w-0 gap-4">
        <Field>
          <FieldLabel htmlFor="report-prompt">보고서 작성 지침</FieldLabel>
          <Textarea id="report-prompt" data-initial-focus rows={8} className="min-h-44" disabled={pending} value={prompt}
            onChange={event => { setPrompt(event.target.value); clear(); }} />
        </Field>
        {feedback}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          <Button variant="ghost" className="mr-auto px-2" disabled={pending || isDefault} onClick={() => void update(true)}>기본값 복원</Button>
          <Button variant="outline" disabled={pending} onClick={close}>{prompt === saved ? "닫기" : "취소"}</Button>
          <Button disabled={pending || !prompt.trim() || prompt === saved} aria-busy={pending} onClick={() => void update(false)}>지침 저장</Button>
        </div>
      </div>
    </WorkspaceDialog>}
  </>;
}

function ReportPolicy({ options, aiEnabled }: { options: ReportOptions; aiEnabled: boolean }) {
  return <>
    <p className="text-st11 text-body">기본 보고서는 AI 연결 없이 사용할 수 있어요.</p>
    <dl className="m-0 divide-y border-y border-line text-st11">
      {[
        ["AI 공급자", reportProvider(options.provider)],
        ["업무 데이터 전송", options.allow_report_data ? "허용" : "차단"],
        ["수동 AI 생성", options.ai_ready ? "사용 가능" : "사용 불가"],
        ["기본 템플릿", options.template === "brief" ? "요약" : "표준"],
      ].map(([name, value]) => <div key={name} className="flex flex-wrap justify-between gap-2 py-2.5">
        <dt className="text-body">{name}</dt><dd className="m-0 font-semibold">{value}</dd>
      </div>)}
    </dl>
    <p className="text-st11 text-body">{reportSchedule(options)}</p>
    <p className="text-st11 text-body">공급자, 주소, 데이터 전송 정책과 예약은 설치 환경에서 설정해요.</p>
    {aiEnabled && options.allow_report_data && <p className="text-st11 text-body">
      AI 생성에서 표준은 업무 기록·이슈 내용과 목표 제목을, 요약은 업무 건수만 보내요. 두 방식 모두 보고 기간과 작성 지침을 보내며 사용자 표시 이름은 별도로 보내지 않아요.
    </p>}
  </>;
}

export default function AdminSettings({ me }: { me: { role: string } }) {
  const { features, error, refresh } = useFeatures();
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 0 } },
  }));
  if (error) return <Retry message="연동 상태를 불러오지 못했어요." retry={refresh} />;
  if (!features) return <p role="status">설정을 불러오는 중…</p>;
  const { scm, llm, public_api_url } = features;
  return (
    <QueryClientProvider client={client}>
      <div className="wm-settings @container min-w-0 w-full">
        <Tabs key={String(scm.enabled)} defaultValue={scm.enabled ? "git" : "reports"} className="min-w-0 gap-4">
          {scm.enabled && <TabsList variant="line" aria-label="설정 분류" className="grid w-full grid-cols-2 gap-4 group-data-horizontal/tabs:h-12 @xl:w-80">
            <TabsTrigger value="git" className="min-h-11"><GitBranch aria-hidden />Git 연동</TabsTrigger>
            <TabsTrigger value="reports" className="min-h-11"><FileText aria-hidden />보고서</TabsTrigger>
          </TabsList>}
          {/* Keep drafts and independent retry states while switching settings. */}
          {scm.enabled && <TabsContent value="git" forceMount className="min-w-0 data-[state=inactive]:hidden">
            <Section<ScmSettings> title="Git 연동" description="저장소, 이슈, 마일스톤을 업무와 연결해요."
              path="/admin/scm/settings" failure="Git 설정을 불러오지 못했어요.">
              {(data) => <GitAddress initial={data} editable={scm.can_manage && me.role === "root"}
                webhook={scm.can_manage && me.role === "root" &&
                  <Section<Webhook> compact title="GitLab 웹훅" description="이슈 배정과 댓글 멘션을 알림으로 받아요. GitLab에 수신 URL과 시크릿을 등록하세요."
                    path="/admin/scm/webhook" failure="웹훅 설정을 불러오지 못했어요.">
                    {data => <WebhookForm initial={data} suggested={public_api_url ? public_api_url + "/api/scm/webhook" : ""} />}
                  </Section>} />}
            </Section>
          </TabsContent>}
          <TabsContent value="reports" forceMount className="min-w-0 data-[state=inactive]:hidden">
            {llm.enabled && llm.can_manage && <>
              {llm.configured ?
                <Section<Models> title="AI 보고서" description="보고서 생성에 사용할 모델을 선택하세요."
                  path="/admin/llm/models" failure="모델 목록을 불러오지 못했어요.">
                  {(data) => <ModelForm initial={data} />}
                </Section>
                : <Alert role="status" className="mb-4">AI 보고서를 사용하려면 설치 환경에서 LLM_BASE_URL을 설정하세요.</Alert>}
            </>}
            {(me.role === "admin" || me.role === "root") &&
              <Section<Settings> title="보고서 작성 방식" description="생성 방식과 전송 정책을 확인하고 AI 작성 지침을 편집해요."
                path="/admin/settings" failure="보고서 설정을 불러오지 못했어요.">
                {data => <>
                  {data.report_options && <ReportPolicy options={data.report_options} aiEnabled={llm.enabled} />}
                  {llm.enabled && llm.can_manage && <PromptForm initial={data} />}
                </>}
              </Section>}
            {!scm.enabled && !llm.enabled && <EmptyList icon={GitBranch} message="사용 가능한 연동이 없어요." />}
          </TabsContent>
        </Tabs>
      </div>
    </QueryClientProvider>
  );
}
