// Run from any working directory; no Next build or service is required.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const { tailwind } = require("../components.json");
assert.equal(tailwind.config, "", "Tailwind 4 uses CSS-first configuration");
assert.equal(tailwind.css, "app/globals.css");
assert.equal(tailwind.cssVariables, true);
const modules = new Set();
for (const folder of ["app", "components", "features", "hooks", "lib", "providers"]) {
  for (const file of fs.readdirSync(path.join(root, folder), { recursive: true })) {
    if (/\.tsx?$/.test(file)) modules.add(folder + "/" + file.replaceAll("\\", "/").replace(/\.tsx?$/, ""));
  }
}

for (const name of modules) {
  assert.doesNotMatch(name, /^components\/[^/]+$/, "Choose ui, shared, layout or a feature: " + name);
  if (!name.startsWith("app/")) {
    assert.match(name, /^[a-z0-9/-]+$/, "Use kebab-case: " + name);
  }
  const file = path.join(root, name);
  const source = fs.readFileSync(file + (fs.existsSync(file + ".tsx") ? ".tsx" : ".ts"), "utf8");
  if (!name.startsWith("components/ui/")) {
    assert.doesNotMatch(source, /\b(?:confirm|prompt|alert)\s*\(/, name + ": use an accessible shadcn dialog or inline feedback");
    assert.doesNotMatch(source, /(?:bg|text|ring|border|fill|stroke)-\[#[\da-f]{3,8}\]/i, name + ": use semantic theme colors");
    assert.doesNotMatch(source, /\btype=["'](?:date|month)["']/, name + ": use DatePicker or TaskMonth");
    assert.doesNotMatch(source, /<(select|dialog|NativeSelect|NativeDialog)\b/, name + ": use shadcn Select or Dialog");
  }
  for (const { fileName: target } of ts.preProcessFile(source, true, true).importedFiles) {
    if (target.endsWith(".css")) continue;
    assert.ok(!target.startsWith("."), name + ": use @/ for " + target);
    if (!target.startsWith("@/")) continue;
    const key = target.slice(2);
    assert.ok(modules.has(key) || modules.has(key + "/index"), name + ": missing or wrong case: " + target);
    if (/^(components\/(ui|shared)|hooks|lib)\//.test(name)) {
      assert.doesNotMatch(key, /^(features|app)\//, name + " should not depend on " + target);
    }
    if (!name.startsWith("app/")) {
      assert.ok(!key.startsWith("app/"), name + " imports route code: " + target);
    }
  }
}
console.log("Frontend module boundaries passed:", modules.size);
