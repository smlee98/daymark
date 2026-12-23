import { PageScroll } from "@/components/layout/page-scroll";
import { DesktopNavigation, NavigationFrame, NavigationItem } from "@/components/layout/navigation";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarSeparator, useSidebar,
} from "@/components/ui/sidebar";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { EmptyList, ListLoading } from "@/components/shared/list-state";
import { Archive, BookOpen, Building2, Check, House, LogOut, Settings, UserRound, UsersRound } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { legacyTabHref, type AccountTab } from "@/lib/workspace-navigation";
import dynamic from "next/dynamic";
import { isFeatureTabAvailable, useFeatures } from "@/hooks/use-features";
import { readLocation, settingsHref, viewHref, views, sources, projectHref, type ProjectLocation, type SettingsSection, type WorkView } from "@/features/workspace/lib/work-navigation";
import ChangePinModal from "@/features/account/components/change-pin-modal";
import TokenDisclosure from "@/features/mcp/components/token-disclosure";
import NotificationBell from "@/features/notification/components/notification-bell";
import WorkspaceReports from "@/features/report/components/workspace-reports";
import WorkspaceInsights, { Inbox } from "@/features/workspace/components/workspace-insights";
import { LegacyReview } from "@/features/workspace/components/legacy-review";
import { ProjectDetail } from "@/features/workspace/components/project-detail";
import WorkspaceHome from "@/features/workspace/components/workspace-home";
import type { WorkspaceTarget } from "@/lib/workspace-item";
import WorkspaceMcpTokens from "@/features/mcp/components/workspace-mcp-tokens";
import { Alert } from "@/components/ui/alert";
import { MobileNavigation } from "@/components/layout/mobile-navigation";
import { WorkspaceSwitcher, type Workspace } from "@/features/workspace/components/workspace-switcher";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { api } from "@/lib/api";
import { logout, type Me } from "@/hooks/use-me";
import { useWorkDetail } from "@/features/workspace/hooks/use-work-detail";
import { WorkDetailDialog } from "@/features/workspace/components/work-detail-dialog";
import { WorkspaceDialog } from "@/components/shared/workspace-dialog";
import { EntryForm, Resource } from "@/features/organization/components/management-forms";
import { OrganizationManagement } from "@/features/organization/components/organization-management";
import { WorkspaceGroups } from "@/features/organization/components/workspace-groups";
import { roleNames, type Member } from "@/features/organization/types";
import { useSpaceList } from "@/hooks/use-space-list";

const base = "/workspaces";

const AccountPanel = dynamic(() => import("@/features/account/components/account-screen").then(module => module.AccountPanel), {
  loading: () => <p role="status">계정 정보를 불러오는 중이에요.</p>,
});
const ConnectGuide = dynamic(() => import("@/features/mcp/components/connect-guide"), {
  loading: () => <p role="status">연동 가이드를 불러오는 중이에요.</p>,
});
const AccountWork = dynamic(() => import("@/features/legacy/components/dashboard-screen"), {
  loading: () => <p role="status">불러오는 중이에요.</p>,
});

const menuViews = ["tasks", "journal", "calendar", "issues", "goals", "projects", "reports", "scm", "inbox", "settings"] as const;

function managementLabel(space: Workspace) {
  return space.role === "owner" || space.role === "admin" ? "조직 관리" : "조직 정보";
}

export function WorkspaceManager({ me }: { me: Me }) {
  return <NavigationFrame><WorkspaceScreen me={me} /></NavigationFrame>;
}

function WorkspaceScreen({ me }: { me: Me }) {
  const client = useQueryClient();
  const router = useRouter();
  const spaces = useSpaceList<Workspace>(base);
  const { features } = useFeatures();
  const path = usePathname();
  const params = useSearchParams();
  const preview = useWorkDetail(readLocation(path, new URLSearchParams(params)));
  const { location, detail } = preview;
  const { account, selector } = location;
  const [pinOpen, setPinOpen] = useState(false);
  const pinTrigger = useRef<HTMLButtonElement>(null);
  const { openMobile: menuOpen, setOpenMobile: setMenuOpen } = useSidebar();
  const [opening, setOpening] = useState(false);
  const [joining, setJoining] = useState(false);
  const joinTrigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (path === "/dashboard" && !account) router.replace(base);
  }, [path, account, router]);

  const available = spaces.isSuccess ? spaces.data : [];
  const hasArchive = available.some(space => space.kind === "personal" && space.has_archive);
  const inArchive = !!account && (account === "collab" || !!sources[location.view] && account !== "notifications");
  const requested = available.find((space) => space.id === location.space);
  const active = requested ?? available.find((space) => space.kind === "personal");
  const unavailable = location.space && !requested && spaces.isSuccess;
  const target = requested ? location.target : undefined;
  const returnSpace = account ? location.space ?? undefined : active?.kind === "organization" ? active.id : undefined;
  const spaceId = account && returnSpace && !unavailable ? returnSpace : active?.id ?? null;
  const view = unavailable && !account ? "home" : location.view === "manage" && active?.kind === "personal" ? "projects" : location.view;
  const settings = view === "settings" ? location.settings : undefined;
  const accountHref = active ? settingsHref(spaceId, "account") : "/account";
  const guideAvailable = isFeatureTabAvailable("guide", features);
  const current = view === "guide" ? "settings" : view === "journalCalendar" ? "calendar" : view;

  function visit(href: string, replace = false) {
    if (!replace && active && preview.open(new URL(href, window.location.href), active.id, document.activeElement as HTMLElement)) return;
    if (replace) window.history.replaceState(null, "", href);
    else if (href !== window.location.pathname + window.location.search) window.history.pushState(null, "", href);
    setMenuOpen(false);
    setJoining(false);
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    });
  }

  function navigate(space: string | null) {
    visit(viewHref(space));
  }

  function follow(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    visit(event.currentTarget.pathname + event.currentTarget.search);
  }

  function hrefFor(key: WorkView) {
    if (key === "scm") return legacyTabHref(key, returnSpace);
    return viewHref(spaceId, key);
  }

  function scopedQueries(workspaceId: string) {
    const prefix = `${base}/${workspaceId}/`;
    return { predicate: (query: { queryKey: readonly unknown[] }) =>
      typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith(prefix) };
  }

  async function open(path: string, body: { name: string } | { code: string }) {
    setOpening(true);
    try {
      const space = await api<Workspace>(path, { method: "POST", body: JSON.stringify(body) });
      if ("code" in body) {
        const scoped = scopedQueries(space.id);
        await client.cancelQueries(scoped);
        client.removeQueries(scoped);
      }
      await spaces.refetch();
      navigate(space.id);
    } finally {
      setOpening(false);
    }
  }

  async function accessChanged(workspaceId: string, left = false) {
    const scoped = scopedQueries(workspaceId);
    await client.cancelQueries(scoped);
    if (left) {
      visit(base, true);
      client.setQueryData<Workspace[]>([base], (items) => items?.filter(({ id }) => id !== workspaceId));
      client.removeQueries(scoped);
    }
    const result = await spaces.refetch();
    if (!left) {
      if (!result.data?.some(({ id, role }) => id === workspaceId && ["owner", "admin"].includes(role))) {
        client.removeQueries({ queryKey: [`${base}/${workspaceId}/audit`], exact: true });
      }
      await client.invalidateQueries(scoped);
    }
  }

  const workTitle = inArchive ? "기록 보관함" : account === "notifications" ? "계정 알림" : target ? "업무 상세" : view === "manage" && active ? managementLabel(active) : views[view][0];
  const showInsights = active && !account && !target && view !== "manage" && view !== "settings" && view !== "inbox";
  const pageTitle = <h1 ref={heading} tabIndex={-1}
    className="text-t3 font-bold tracking-[-0.015em] outline-none sm:text-t2">{workTitle}</h1>;
  const accountName = me.display_name || me.name;
  const initials = Array.from(accountName.trim())[0] || "나";
  const sourceLinks = sources[current] || current === "scm" ? <SourceLinks view={current} account={account}
    journalCalendar={view === "journalCalendar"} spaceId={spaceId} returnSpace={returnSpace} follow={follow} /> : null;
  const menu = (
    <>
      <SidebarContent className="overscroll-contain group-data-[collapsible=icon]:overflow-y-auto">
        <SidebarGroup className="px-3 py-3">
          <nav aria-label="현재 공간 메뉴">
            <SidebarMenu>
              <NavigationItem label="업무 홈" active={current === "home"}>
                {account ? <a href={viewHref(returnSpace ?? null)} onClick={follow}><House aria-hidden /><span>업무 홈</span></a>
                  : <button type="button" aria-current={current === "home" ? "page" : undefined} onClick={() => navigate(spaceId)}>
                    <House aria-hidden /><span>업무 홈</span>
                  </button>}
              </NavigationItem>
              {menuViews.map(key => {
                if (key === "reports" && active?.role === "guest") return null;
                if (key === "scm" && !isFeatureTabAvailable("scm", features)) return null;
                const [label, Icon] = views[key];
                return <NavigationItem key={key} label={label} active={!inArchive && current === key}>
                  <a href={hrefFor(key)} onClick={follow} aria-current={!inArchive && current === key ? "page" : undefined}>
                    <Icon aria-hidden /><span>{label}</span>
                  </a>
                </NavigationItem>;
              })}
              {active?.kind === "organization" && <NavigationItem label={managementLabel(active)} active={current === "manage"}>
                <button type="button" aria-current={current === "manage" ? "page" : undefined} onClick={() => visit(viewHref(active.id, "manage"))}>
                  <UsersRound aria-hidden /><span>{managementLabel(active)}</span>
                </button>
              </NavigationItem>}
            </SidebarMenu>
          </nav>
        </SidebarGroup>
        {available.length > 1 && <>
        <SidebarSeparator />
        <SidebarGroup className="px-3 py-3">
          <section aria-label="공간 전환">
            <SidebarGroupLabel className="gap-2 px-3">내 공간 <span aria-hidden className="tabular-nums">{available.length}</span></SidebarGroupLabel>
            <SidebarMenu>
              {available.map(space => {
                const Icon = space.kind === "personal" ? UserRound : Building2;
                const currentSpace = space.id === active?.id;
                return <NavigationItem key={space.id} label={space.name} active={currentSpace}>
                  <button type="button" aria-pressed={currentSpace} onClick={() => navigate(space.id)}>
                    <Icon aria-hidden />
                    <span className="truncate">{space.name}</span>
                    {currentSpace && <Check className="ml-auto group-data-[collapsible=icon]:hidden" aria-hidden />}
                  </button>
                </NavigationItem>;
              })}
            </SidebarMenu>
          </section>
        </SidebarGroup>
        </>}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border p-3">
        <nav aria-label="계정 및 기타 메뉴">
          <SidebarMenu>
            {hasArchive && <NavigationItem label="기록 보관함" active={inArchive}>
              <a href={legacyTabHref("summaries", returnSpace)} onClick={follow} aria-current={inArchive ? "page" : undefined}>
                <Archive aria-hidden /><span>기록 보관함</span>
              </a>
            </NavigationItem>}
            {me.role !== "user" && <NavigationItem label="설치 관리"><Link href="/admin">
              <Settings aria-hidden /><span>설치 관리</span></Link></NavigationItem>}
            {guideAvailable && <NavigationItem label="연동 가이드" active={settings === "guide" || account === "guide"}>
              <a href={settingsHref(spaceId, "guide")} onClick={follow}>
                <BookOpen aria-hidden /><span>연동 가이드</span>
              </a>
            </NavigationItem>}
            <NavigationItem label="내 계정" active={settings === "account"}>
              <a href={accountHref} onClick={active ? follow : undefined}>
                <UserRound aria-hidden /><span>내 계정</span>
              </a>
            </NavigationItem>
            <NavigationItem label="로그아웃">
              <button type="button" onClick={() => { client.clear(); logout(router); }}>
                <LogOut aria-hidden /><span>로그아웃</span>
              </button>
            </NavigationItem>
          </SidebarMenu>
        </nav>
        {account && <div className="flex flex-wrap gap-2 px-3 group-data-[collapsible=icon]:hidden">
          {features?.mcp.usable && <TokenDisclosure key={account}>
            {token => <code className="w-full break-all rounded-sm bg-background p-2 text-center">{token}</code>}
          </TokenDisclosure>}
          {!me.login_id && <Button variant="outline" size="sm" ref={pinTrigger} onClick={() => setPinOpen(true)}>PIN 변경</Button>}
        </div>}
      </SidebarFooter>
    </>
  );
  return (
    <>
      <DesktopNavigation label="공간 메뉴">{menu}</DesktopNavigation>
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col bg-background [--bar-height:3.5rem] md:[--bar-height:4rem]">
        <header className="sticky top-0 z-10 bg-background shadow-[inset_0_-1px_var(--border)]">
          <div className="wm-frame flex h-14 items-center gap-0 px-1 sm:gap-1 sm:px-2 md:h-16 md:gap-3 md:px-4 lg:gap-4 lg:px-6">
            <MobileNavigation title="공간 메뉴" open={menuOpen} setOpen={setMenuOpen} destination={heading}>
              {menu}
            </MobileNavigation>
            {active && <WorkspaceSwitcher active={active} spaces={available} navigate={navigate} trigger={joinTrigger} join={() => setJoining(true)} />}
            {showInsights && <WorkspaceInsights key={active.id + ":" + active.role} base={base + "/" + active.id}
              visit={visit} workspaceId={active.id} workspaceName={active.name} readOnly={active.role === "guest"}
              refreshRecords={() => client.invalidateQueries({ queryKey: [base + "/" + active.id + "/records"], exact: true })} />}
            <div className={"flex shrink-0 items-center gap-1 md:gap-2" + (showInsights ? "" : " ml-auto")}>
              <Separator orientation="vertical" className="hidden data-vertical:h-5 data-vertical:self-center sm:block" />
              <ThemeToggle />
              <a href={accountHref} onClick={active ? follow : undefined} aria-label={accountName + " 계정 보기"}
                className="flex shrink-0 items-center gap-2 rounded-md p-1 no-underline hover:bg-muted">
                <Avatar aria-hidden><AvatarFallback>{initials}</AvatarFallback></Avatar>
                <span className="hidden max-w-40 truncate text-st11 font-medium text-body xl:inline">{accountName}</span>
              </a>
            </div>
          </div>
        </header>
        {pinOpen && <ChangePinModal menuTrigger={pinTrigger} onClose={() => setPinOpen(false)} />}
        {joining && <WorkspaceDialog title="조직 만들기 및 참여" returnTo={joinTrigger} busy={opening} close={() => setJoining(false)}>
          <fieldset disabled={opening} className="grid min-w-0 gap-5">
            <EntryForm id="organization-name" label="새 조직 이름" button="조직 만들기" maxLength={100}
              success="조직을 만들었어요." submit={name => open(base, { name })} />
            <Separator />
            <EntryForm id="workspace-invite" label="받은 초대 코드" button="참여하기" maxLength={128}
              success="조직에 참여했어요." submit={code => open(base + "/join", { code })} />
          </fieldset>
        </WorkspaceDialog>}
        <main className="wm-content wm-rails wm-page" onClick={event => preview.follow(event, active?.id)}>
          <PageScroll key={account ?? view + ":" + (spaceId ?? "") + ":" + (settings ?? "") + ":" + (location.project?.id ?? "") + ":" + (location.project?.tab ?? "")}>
            {account ? <>
              <div className="mb-5 flex min-w-0 items-center justify-between gap-3">
                {pageTitle}
                <NotificationBell key={me.id} returnSpace={returnSpace}
                  onOpenAll={() => visit(legacyTabHref("notifications", returnSpace))} />
              </div>
              {sourceLinks}
              {(!inArchive || account === "collab") && <p className="my-5 text-st11 text-muted-foreground">{account === "collab"
                ? "계정 간에 직접 주고받은 기록을 관리해요."
                : account === "notifications" ? "공간 알림을 제외한 내 계정의 알림이에요."
                : "이 연결은 내 계정에만 적용돼요."}</p>}
              <AccountWork key={account} userId={me.id} tab={account} selector={selector} returnSpace={returnSpace}
                setTab={tab => visit(legacyTabHref(tab, returnSpace))} />
            </> : <>
              {unavailable && active && <Alert role="status" className="mb-4">요청한 공간에 접근할 수 없어 개인 공간으로 돌아왔어요.</Alert>}
              {location.invalid && <Alert role="status" className="mb-4">업무 주소가 올바르지 않아 홈을 표시해요.</Alert>}
              <Resource query={spaces}>{() => !active ? (
                <Alert role="status" className="grid justify-items-start gap-3">
                  <p>{available.length ? "메뉴에서 이용할 공간을 선택해 주세요." : "이용할 수 있는 공간이 없어요. 초대 코드로 조직에 참여할 수 있어요."}</p>
                  {!available.length && <Button ref={joinTrigger} onClick={() => setJoining(true)}>조직 만들기 및 참여</Button>}
                  <Button type="button" variant="outline" disabled={spaces.isFetching}
                    onClick={() => void spaces.refetch()}>공간 다시 확인</Button>
                </Alert>
              ) : (
                <WorkspaceDetail key={active.id + ":" + active.role + ":" + view} space={active} me={me} view={view} title={pageTitle} sourceLinks={sourceLinks}
                  headingRef={heading} project={location.project} target={target} settings={settings} follow={follow} changePin={() => setPinOpen(true)}
                  accessChanged={(left) => accessChanged(active.id, left)} />
              )}</Resource>
            </>}
          </PageScroll>
          {detail && active && !unavailable && spaces.isSuccess && <WorkDetailDialog
            target={detail} opener={preview.opener} fallback={heading} close={preview.close}>
            <WorkspaceHome key={detail.kind + ":" + detail.id} view="home" target={detail} inDialog title={null} sourceLinks={null}
              workspaceId={active.id} workspaceName={active.name} personal={active.kind === "personal"}
              userId={me.id} role={active.role} />
          </WorkDetailDialog>}
        </main>
      </div>
    </>
  );
}

function SourceLinks({ view, account, spaceId, returnSpace, follow, journalCalendar }: {
  view: WorkView; journalCalendar: boolean; account?: AccountTab; spaceId: string | null; returnSpace?: string;
  follow: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const { features } = useFeatures();
  const tab = sources[view];
  const items: [string, string, boolean][] = [];
  if (account && (account === "collab" || tab && account !== "notifications")) {
    for (const [key, label] of [["summaries", "업무일지"], ["issues", "이슈"], ["goals", "목표"], ["workspace", "캘린더"], ["collab", "공유 관리"]] as const) {
      items.push([label, legacyTabHref(key, returnSpace), key === account]);
    }
  } else if (view === "calendar") {
    items.push(["할 일 일정", viewHref(spaceId, view), !journalCalendar], ["업무일지", viewHref(spaceId, "journalCalendar"), journalCalendar]);
  } else if (view === "inbox") {
    items.push(["공간 알림", viewHref(spaceId, view), !account], ["계정 알림", legacyTabHref("notifications", returnSpace), !!account]);
  } else if (view === "scm" && isFeatureTabAvailable("scmmanage", features)) {
    items.push(["저장소", legacyTabHref("scm", returnSpace), account !== "scmmanage"],
      ["Git 보드", legacyTabHref("scmmanage", returnSpace), account === "scmmanage"]);
  }
  if (!items.length) return null;
  return <nav aria-label={account && view !== "inbox" && tab ? "보관함 메뉴" : views[view][0] + " 범위"} className="wm-section-line flex flex-wrap gap-x-5">
    {items.map(([name, href, selected]) => <a key={href} href={href} onClick={follow}
      aria-current={selected ? "page" : undefined}
      className="flex min-h-11 items-center border-b-2 border-transparent text-st11 font-medium text-body no-underline hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-accent-foreground">{name}</a>)}
  </nav>;
}

function Projects({ route, space, follow }: { route: string; space: Workspace; follow: Follow }) {
  const members = useSpaceList<Member>(route + "/members", space.kind === "organization" && space.role !== "guest");
  return <WorkspaceGroups route={route} type="projects" canManage={space.role === "owner" || space.role === "admin"}
    members={members.data} projectLink={id => ({ href: projectHref(space.id, id), onClick: follow })} />;
}

type Follow = (event: MouseEvent<HTMLAnchorElement>) => void;

function WorkspaceDetail({ space, me, view, project, headingRef, accessChanged, target, title, sourceLinks, changePin, settings, follow }: {
  headingRef: Ref<HTMLHeadingElement>; settings?: SettingsSection; project?: ProjectLocation; follow: Follow;
  title: ReactNode; sourceLinks: ReactNode; target?: WorkspaceTarget; changePin: () => void;
  space: Workspace; me: Me; view: WorkView; accessChanged: (left?: boolean) => Promise<void>;
}) {
  const client = useQueryClient();
  const { features, error, refresh } = useFeatures();
  const personal = space.kind === "personal";
  const route = base + "/" + space.id;
  const guest = space.role === "guest";
  const returnSpace = personal ? undefined : space.id;
  const guideAvailable = isFeatureTabAvailable("guide", features);
  if (view === "projects" && project) {
    return <ProjectDetail headingRef={headingRef} key={project.id} space={space} userId={me.id} project={project} follow={follow} />;
  }
  if (view === "home" || view === "tasks" || view === "calendar" || view === "journalCalendar" || view === "journal" || view === "issues" || view === "goals") {
    return <WorkspaceHome view={view} title={title} sourceLinks={sourceLinks} workspaceId={space.id} workspaceName={space.name} personal={personal}
      userId={me.id} role={space.role} target={target} />;
  }
  return <div className="wm-work-view flex min-w-0 flex-1 flex-col gap-5">
    {title}
    {sourceLinks}
    {view === "projects" && <Projects route={route} space={space} follow={follow} />}
    {view === "manage" && !personal &&
      <OrganizationManagement route={route} name={space.name} role={space.role} userId={me.id} accessChanged={accessChanged} />}
    {view === "inbox" && <Inbox base={route} workspaceId={space.id} readOnly={guest}
      refreshRecords={() => client.invalidateQueries({ queryKey: [route + "/records"], exact: true })} />}
    {view === "reports" && (guest ? <Alert>게스트는 보고서를 열 수 없어요.</Alert> : <WorkspaceReports base={route} />)}
    {settings && <nav aria-label="설정 메뉴" className="wm-section-line flex flex-wrap gap-x-4 sm:gap-x-6">
      {([["space", "공간 설정"], ["account", "내 계정 관리"], ["guide", "연동 가이드"]] as const).map(([key, label]) =>
        key !== "guide" || guideAvailable ? <a key={key} href={settingsHref(space.id, key)} onClick={follow}
          aria-current={settings === key ? "page" : undefined}
          className="flex min-h-11 items-center border-b-2 border-transparent text-st11 font-medium text-body no-underline hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-accent-foreground">
          {label}
        </a> : null)}
    </nav>}
    {settings && error && <Alert>연동 상태를 불러오지 못했어요. <Button variant="outline" onClick={() => void refresh()}>다시 시도</Button></Alert>}
    {settings === "account" && <AccountPanel me={me} changePin={changePin} />}
    {settings === "guide" && (guideAvailable ? <>
      <div className="flex flex-wrap items-center gap-3">
        <p className="mr-auto text-st11 text-body">개인 계정과 외부 도구를 연결합니다.{features?.mcp.usable && !guest && <> 공간 전용 토큰은 <a href={settingsHref(space.id, "space")} onClick={follow} className="underline underline-offset-4">공간 설정</a>에서 관리하세요.</>}</p>
        {features?.mcp.usable && <TokenDisclosure>{token => <code className="break-all">{token}</code>}</TokenDisclosure>}
      </div>
      <ConnectGuide returnSpace={returnSpace} accountHref={settingsHref(space.id, "account")} />
    </> : !error && (features
      ? <EmptyList icon={BookOpen} message="사용 가능한 연동이 없어요." />
      : <ListLoading>연동 상태를 확인하고 있어요.</ListLoading>))}
    {settings === "space" && <section aria-label="공간 정보" className="flex min-w-0 flex-wrap items-center gap-3">
      <div className="grid min-w-0 flex-1 gap-1">
        <h2 className="text-t5 font-semibold [overflow-wrap:anywhere]">{personal ? "나의 공간" : space.name}</h2>
        <p className="text-st11 text-body">{personal ? "개인 공간" : "조직 공간 · " + roleNames[space.role]}</p>
      </div>
      {!personal && <Button variant="outline" size="sm" asChild>
        <a href={viewHref(space.id, "manage")} onClick={follow}>{managementLabel(space)}</a>
      </Button>}
    </section>}
    {settings === "space" && !guest && <div className="wm-space-tools grid min-h-0 min-w-0 flex-1 gap-6 border-t border-line pt-4">
      {(!personal || space.role === "owner") && <LegacyReview base={route} organizationName={personal ? undefined : space.name}
        refreshRecords={async () => {
          await Promise.all([client.invalidateQueries({ queryKey: [route + "/records"], exact: true }),
            client.invalidateQueries({ queryKey: [base], exact: true })]);
        }} />}
      <WorkspaceMcpTokens route={route} />
    </div>}
    {view === "manage" && !guest && features?.mcp.usable && <Button asChild variant="outline" className="self-start">
      <a href={settingsHref(space.id, "space")} onClick={follow}>공간 MCP 토큰 관리</a>
    </Button>}
  </div>;
}
