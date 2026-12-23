import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

export function ListLoading({ children }: { children: ReactNode }) {
  return <div role="status" className="grid gap-3">
    <span className="sr-only">{children}</span>
    <Skeleton className="h-6 w-1/3 max-w-44" />
    <Skeleton className="h-16 w-full" />
  </div>;
}

export function EmptyList({ icon: Icon, message, children }: {
  icon: LucideIcon;
  message: string;
  children?: ReactNode;
}) {
  return <Empty className="gap-3 px-4 py-6 sm:py-8">
    <EmptyHeader>
      <EmptyMedia variant="icon" aria-hidden="true"><Icon /></EmptyMedia>
      <EmptyDescription role="status">{message}</EmptyDescription>
    </EmptyHeader>
    {children && <EmptyContent>{children}</EmptyContent>}
  </Empty>;
}
