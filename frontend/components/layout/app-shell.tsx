import { PageScroll } from "@/components/layout/page-scroll";
import { useRouter } from "next/navigation";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  ChartColumn, FileText, History, House, LogOut, Settings, UserRound, Users, Wrench,
} from "lucide-react";

import { MobileNavigation } from "@/components/layout/mobile-navigation";
import TokenDisclosure from "@/features/mcp/components/token-disclosure";
import { Button } from "@/components/ui/button";
import { DesktopNavigation, NavigationFrame, NavigationItem } from "@/components/layout/navigation";
import { SidebarContent, SidebarFooter, SidebarGroup, SidebarMenu, SidebarSeparator, useSidebar } from "@/components/ui/sidebar";
import { useFeatures } from "@/hooks/use-features";
import { logout, type Me } from "@/hooks/use-me";
import ChangePinModal from "@/features/account/components/change-pin-modal";

const navIcons = {
  dashboard: ChartColumn, users: Users, reports: FileText, mcp: Wrench, audit: History,
  settings: Settings,
};

export interface NavItem {
  key: keyof typeof navIcons;
  label: string;
}

const roleLabel: Record<string, string> = {
  user: "사용자",
  admin: "관리자",
  root: "최고관리자",
};

type AppShellProps = {
  me: Me;
  items: readonly NavItem[];
  active: string;
  onSelect: (key: string) => void;
  children: React.ReactNode;
};

export default function AppShell(props: AppShellProps) {
  return <NavigationFrame><AdminShell {...props} /></NavigationFrame>;
}

function AdminShell({ me, items, active, onSelect, children }: AppShellProps) {
  const router = useRouter();
  const activeLabel = items.find(item => item.key === active)?.label;
  const { openMobile: mobileOpen, setOpenMobile: setMobileOpen } = useSidebar();
  const [pinOpen, setPinOpen] = useState(false);
  const pinTrigger = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const { features, error: featureError, refresh } = useFeatures();

  function select(key: string, mobile: boolean) {
    onSelect(key);
    if (mobile) {
      setMobileOpen(false);
      window.scrollTo(0, 0);
    }
  }

  function menu(mobile: boolean) {
    return (
      <>
        <SidebarContent className="overscroll-contain group-data-[collapsible=icon]:overflow-y-auto">
          <SidebarGroup className="px-3 py-3">
            <nav aria-label="업무 및 관리">
              <SidebarMenu>
                <NavigationItem label="업무 홈">
                  <Link href="/workspaces"><House aria-hidden /><span>업무 홈</span></Link>
                </NavigationItem>
                <NavigationItem label="설치 관리">
                  <Link href="/admin" aria-current="location"><Settings aria-hidden /><span>설치 관리</span></Link>
                </NavigationItem>
              </SidebarMenu>
            </nav>
          </SidebarGroup>
          <SidebarSeparator />
          <SidebarGroup className="px-3 py-3">
            <nav aria-label="설치 관리 메뉴">
              <SidebarMenu>
                {items.map(it => {
                  const on = active === it.key;
                  const Icon = navIcons[it.key];
                  return <NavigationItem key={it.key} label={it.label} active={on}>
                    <button type="button" aria-current={on ? "page" : undefined} onClick={() => select(it.key, mobile)}>
                      <Icon aria-hidden /><span>{it.label}</span>
                    </button>
                  </NavigationItem>;
                })}
              </SidebarMenu>
            </nav>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="border-t border-sidebar-border p-3">
          <div className="flex items-center gap-1 px-2 group-data-[collapsible=icon]:px-0">
            <p className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 text-st11 [overflow-wrap:anywhere] group-data-[collapsible=icon]:hidden">
              <span className="font-semibold">{me.display_name || me.login_id || "로그인한 계정"}</span>
              <span className="text-t7 text-muted-foreground">{roleLabel[me.role] ?? me.role}</span>
            </p>
            {!mobile && <ThemeToggle />}
          </div>
          <SidebarMenu>
            <NavigationItem label="내 계정">
              <Link href="/account"><UserRound aria-hidden /><span>내 계정</span></Link>
            </NavigationItem>
            <NavigationItem label="로그아웃">
              <button type="button" onClick={() => logout(router)}><LogOut aria-hidden /><span>로그아웃</span></button>
            </NavigationItem>
          </SidebarMenu>
          {(!me.login_id || features?.mcp.usable) && <div className="flex flex-wrap gap-2 px-3 group-data-[collapsible=icon]:hidden">
            {features?.mcp.usable && (!mobile || mobileOpen) &&
              <TokenDisclosure key={me.id + ":" + active + ":" + features?.mcp.usable}>
                {token => <code className="w-full break-all rounded-sm bg-background p-2 text-center">{token}</code>}
              </TokenDisclosure>}
            {!me.login_id && <Button type="button" variant="outline" size="sm" ref={pinTrigger} onClick={() => setPinOpen(true)}>PIN 변경</Button>}
          </div>}
        </SidebarFooter>
      </>
    );
  }

  return (
    <>
      <DesktopNavigation label="설치 관리">{menu(false)}</DesktopNavigation>
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col bg-background [--bar-height:4rem] md:[--bar-height:0px]">
        <header className="sticky top-0 z-10 flex min-h-16 items-center gap-2 border-b bg-background px-4 py-2 md:hidden">
          <MobileNavigation title="설치 관리 메뉴" open={mobileOpen} setOpen={setMobileOpen} destination={main}>
            {menu(true)}
          </MobileNavigation>
          <div className="grid min-w-0">
            <span className={activeLabel ? "text-t7 text-muted-foreground" : "text-t6 font-semibold"}>설치 관리</span>
            {activeLabel && <span className="truncate text-t6 font-semibold">{activeLabel}</span>}
          </div>
          <ThemeToggle className="ml-auto" />
        </header>

        <main ref={main} tabIndex={-1} className="wm-shell-main wm-content wm-rails wm-page">
          <PageScroll key={active}>
            {featureError && (
              <p role="status" className="wm-settings flex flex-wrap items-center gap-2 text-st11 text-body">
                연동 상태를 불러오지 못했습니다. 기본 업무는 계속 사용할 수 있습니다.{" "}
                <Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>다시 시도</Button>
              </p>
            )}
            {children}
          </PageScroll>
        </main>

        {pinOpen && <ChangePinModal menuTrigger={pinTrigger} onClose={() => setPinOpen(false)} />}
      </div>
    </>
  );
}
