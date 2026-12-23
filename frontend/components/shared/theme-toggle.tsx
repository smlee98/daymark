"use client";

import { useEffect } from "react";
import { Moon, Sun } from "lucide-react";

import { Button } from "@/components/ui/button";
import { systemDark, themeKey } from "@/lib/theme";

function applyTheme(preference: string | null) {
  const root = document.documentElement;
  if (preference === "dark" || preference === "light") root.dataset.theme = preference;
  else delete root.dataset.theme;
  root.classList.toggle("dark", root.dataset.theme
    ? root.dataset.theme === "dark" : window.matchMedia(systemDark).matches);
}

export function ThemeSync() {
  useEffect(() => {
    const media = window.matchMedia(systemDark);
    function onSystemChange() {
      if (!document.documentElement.dataset.theme) applyTheme(null);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === themeKey || event.key === null) applyTheme(event.newValue);
    }
    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return null;
}

function toggleTheme() {
  const value = document.documentElement.classList.contains("dark") ? "light" : "dark";
  applyTheme(value);
  try {
    localStorage.setItem(themeKey, value);
  } catch {
    // Retain the choice for this document when browser storage is unavailable.
  }
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  return <Button type="button" variant="ghost" size="icon" title="화면 모드 전환"
    className={"size-10 shrink-0 text-body " + className} onClick={toggleTheme}>
    <Moon className="size-[18px] dark:hidden" aria-hidden />
    <span className="sr-only dark:hidden">다크 모드로 전환</span>
    <Sun className="hidden size-[18px] dark:block" aria-hidden />
    <span className="sr-only hidden dark:block">라이트 모드로 전환</span>
  </Button>;
}
