import { workspaceHref } from "@/lib/workspace-item";
import { legacyRecordTab } from "@/lib/workspace-navigation";
import CollabHub from "@/features/collaboration/components/collab-hub";
import ConnectGuide from "@/features/mcp/components/connect-guide";
import GoalsPanel from "@/features/goal/components/goals-panel";
import IssuesPanel from "@/features/issue/components/issues-panel";
import LegacyRecordLink from "@/features/legacy/components/legacy-record-link";
import NotificationsPanel from "@/features/notification/components/notifications-panel";
import ReceivedSection from "@/features/collaboration/components/received-section";
import ScmManage from "@/features/scm/components/scm-manage";
import ScmPanel from "@/features/scm/components/scm-panel";
import SummariesMasterDetail from "@/features/summary/components/summaries-master-detail";
import WorkCalendar from "@/features/calendar/components/work-calendar";
import { Button } from "@/components/ui/button";
import { isFeatureTabAvailable, useFeatures } from "@/hooks/use-features";

const currentViews: Record<string, [label: string, view: string]> = {
  summaries: ["업무일지", "journal"],
  issues: ["이슈", "issues"],
  goals: ["목표", "goals"],
  workspace: ["업무일지", "calendar"],
};

export default function AccountWork({ tab: selectedTab, returnSpace, userId, selector, setTab }: {
  tab: string; returnSpace?: string; userId: string; selector?: string | null; setTab: (tab: string) => void;
}) {
  const { features, error, refresh } = useFeatures();
  const hasScm = isFeatureTabAvailable("scm", features);
  const tab = isFeatureTabAvailable(selectedTab, features) ? selectedTab : "";
  const current = Object.hasOwn(currentViews, tab) ? currentViews[tab] : undefined;
  const destination = new URLSearchParams();
  if (returnSpace) destination.set("space", returnSpace);
  if (current) destination.set("view", current[1]);
  if (tab === "workspace") destination.set("mode", "journal");
  const panels = !tab ? (
    <section className="wm-settings grid justify-items-start gap-3">
      {!features && !error ? <p role="status">연동 상태를 확인하고 있어요.</p> : <>
        <p role="status">{error ? "연동 상태를 확인하지 못했어요."
          : selectedTab === "guide" ? (hasScm ? "현재 연결에서 제공하는 연동 가이드가 없어요." : "사용 가능한 연동이 없어요.") : hasScm
          ? "Git 계정을 연결하면 보드를 사용할 수 있어요." : "이 설치에서는 Git 연동을 사용하지 않아요."}</p>
        {error && <Button type="button" variant="outline" onClick={() => void refresh()}>다시 시도</Button>}
        {hasScm &&
          <Button type="button" onClick={() => setTab("scm")}>형상관리로 이동</Button>}
        <Button asChild variant="outline"><a href={returnSpace ? workspaceHref(returnSpace) : "/workspaces"}>업무 홈으로 이동</a></Button>
      </>}
    </section>
  ) : (
    <>
      {current && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <p className="text-st11 text-body">보관함에서는 기존 기록을 수정하고 관리할 수 있어요.</p>
        <Button asChild variant="outline"><a href={"/workspaces?" + destination}>{current[0]} 작성 화면으로 이동</a></Button>
      </div>}
      {tab === "workspace" && (
        <div className="wm-settings grid min-w-0 gap-5">
          <WorkCalendar source="me" editable />
        </div>
      )}
      {tab === "summaries" && (
        <>
          <SummariesMasterDetail />
          <div className="mt-4">
            <ReceivedSection />
          </div>
        </>
      )}
      {tab === "issues" && <IssuesPanel />}
      {tab === "goals" && <GoalsPanel />}
      {tab === "scm" && <ScmPanel key={userId} />}
      {tab === "scmmanage" && (
        <div className="wm-settings grid min-w-0 gap-5">
          <ScmManage key={userId} />
        </div>
      )}
      {tab === "collab" && <CollabHub />}
      {tab === "notifications" && <NotificationsPanel returnSpace={returnSpace} onOpenCollab={() => setTab("collab")} />}
      {tab === "guide" && <ConnectGuide key={userId} returnSpace={returnSpace} />}
    </>
  );
  return legacyRecordTab(tab) && selector !== undefined
    ? <LegacyRecordLink key={tab + ":" + selector} tab={tab} id={selector} returnSpace={returnSpace}>{panels}</LegacyRecordLink>
    : panels;
}
