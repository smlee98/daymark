import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ThemeSync } from "@/components/shared/theme-toggle";
import { initialTheme } from "@/lib/theme";
import "./globals.css";
import "../components/layout/desktop.css";

export const metadata: Metadata = {
  applicationName: "Daymark",
  title: "Daymark — 할 일과 업무 기록",
  description: "개인과 팀의 할 일, 일정, 업무일지를 한곳에서 관리하세요.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: initialTheme }} /></head>
      <body className="m-0 bg-background text-foreground"><ThemeSync />{children}</body>
    </html>
  );
}
