import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  ...nextVitals,
  {
    // Stock shadcn Sidebar hook initializes its media query after hydration.
    // Remove this single-file exception when the registry hook no longer needs it.
    files: ["hooks/use-mobile.ts"],
    rules: { "react-hooks/set-state-in-effect": "off" },
  },
]);
