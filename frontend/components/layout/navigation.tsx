import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Daymark } from "@/components/shared/daymark";
import {
  Sidebar, SidebarHeader, SidebarMenuButton, SidebarMenuItem,
  SidebarProvider, SidebarTrigger, useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";

export function NavigationFrame({ children }: { children: ReactNode }) {
  return <TooltipProvider delayDuration={250}>
    <SidebarProvider
      onKeyDown={event => {
        // Keep the sidebar shortcut from switching layers behind dialogs and editors.
        if ((event.ctrlKey || event.metaKey) && event.key === "b" && event.target instanceof HTMLElement &&
            event.target.closest('[role="dialog"], [role="alertdialog"], input, textarea, [contenteditable="true"]')) {
          event.stopPropagation();
        }
      }}
      style={{ "--sidebar-width": "15rem", "--sidebar-width-icon": "4rem" } as CSSProperties}>
      {children}
    </SidebarProvider>
  </TooltipProvider>;
}

export function DesktopNavigation({ label, children }: { label: string; children: ReactNode }) {
  const { isMobile, open } = useSidebar();
  // The Korean mobile Sheet owns nested dialog dismissal and destination focus.
  if (isMobile) return null;
  const action = open ? "사이드바 접기" : "사이드바 펼치기";
  return <Sidebar collapsible="icon" role="complementary" aria-label={label} className="border-sidebar-border">
    <SidebarHeader className="h-16 shrink-0 flex-row items-center gap-2 border-b border-sidebar-border px-4 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <div className="flex flex-1 items-center pl-1 group-data-[collapsible=icon]:hidden">
        <Daymark />
      </div>
      <SidebarTrigger aria-label={action} aria-expanded={open} aria-keyshortcuts="Control+b Meta+b"
        title={action + " (Ctrl/⌘ B)"} className="size-9 shrink-0" />
    </SidebarHeader>
    {children}
  </Sidebar>;
}

export function NavigationItem({ label, active = false, children }: {
  label: string; active?: boolean; children: ReactElement;
}) {
  const { open, isMobile } = useSidebar();
  return <SidebarMenuItem>
    <SidebarMenuButton asChild isActive={active} aria-label={label} tooltip={!open && !isMobile ? label : undefined}
      className="h-11 gap-3 px-3 transition-colors md:h-9 group-data-[collapsible=icon]:mx-auto">
      {children}
    </SidebarMenuButton>
  </SidebarMenuItem>;
}
