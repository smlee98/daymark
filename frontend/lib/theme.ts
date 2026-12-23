export const themeKey = "wm:theme";
export const systemDark = "(prefers-color-scheme: dark)";

// This fixed script runs before body paint, even on statically generated routes.
// An absent preference follows the OS without writing into browser storage.
export const initialTheme = `(() => {
  const root = document.documentElement;
  let value;
  try { value = localStorage.getItem("${themeKey}"); } catch {}
  if (value === "dark" || value === "light") root.dataset.theme = value;
  root.classList.toggle("dark", root.dataset.theme
    ? root.dataset.theme === "dark" : matchMedia("${systemDark}").matches);
})();`;
