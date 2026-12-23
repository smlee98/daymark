// Run from any working directory; no Next build or service is required.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

const filename = path.resolve(__dirname, "../features/calendar/lib/schedule-layout.ts");
const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 },
});
const compiled = { exports: {} };
new Function("exports", outputText)(compiled.exports);
const { layoutWeek } = compiled.exports;

function event(id, start, end = start) {
  return { id, title: id, start, end, tone: "task" };
}

test("clips inclusive spans across a leap day, month, and week boundary", () => {
  const eventAcrossWeeks = event("range", "2032-02-20", "2032-03-08");
  const result = layoutWeek("2032-02-23", [eventAcrossWeeks], 1);
  assert.deepEqual(Object.keys(result), [
    "2032-02-23", "2032-02-24", "2032-02-25", "2032-02-26", "2032-02-27", "2032-02-28", "2032-02-29",
  ]);
  assert.deepEqual(result["2032-02-23"].bars, [
    { entry: eventAcrossWeeks, lane: 0, span: 7, continuesBefore: true, continuesAfter: true },
  ]);
  assert.deepEqual(result["2032-02-29"], { count: 1, hidden: 0, bars: [] });
  assert.deepEqual(layoutWeek("2032-03-01", [eventAcrossWeeks], 1)["2032-03-01"].bars[0],
    { entry: eventAcrossWeeks, lane: 0, span: 7, continuesBefore: true, continuesAfter: true });
  assert.deepEqual(layoutWeek("2032-03-08", [eventAcrossWeeks], 1)["2032-03-08"].bars[0],
    { entry: eventAcrossWeeks, lane: 0, span: 1, continuesBefore: true, continuesAfter: false });
});

test("overlap hides only congested days and splits the visible segments", () => {
  const long = event("long", "2026-12-21", "2026-12-27");
  const blocker = event("blocker", "2026-12-22", "2026-12-25");
  const split = event("split", "2026-12-21", "2026-12-23");
  const late = event("late", "2026-12-25", "2026-12-27");
  const result = layoutWeek("2026-12-21", [split, long, blocker, late], 2);
  assert.deepEqual(result["2026-12-21"].bars, [
    { entry: long, lane: 0, span: 7, continuesBefore: false, continuesAfter: false },
    { entry: split, lane: 1, span: 1, continuesBefore: false, continuesAfter: true },
  ]);
  assert.deepEqual(result["2026-12-22"], {
    count: 3, hidden: 1, bars: [{ entry: blocker, lane: 1, span: 4, continuesBefore: false, continuesAfter: false }],
  });
  assert.deepEqual(result["2026-12-23"], { count: 3, hidden: 1, bars: [] });
  assert.deepEqual(result["2026-12-26"].bars, [
    { entry: late, lane: 1, span: 2, continuesBefore: true, continuesAfter: false },
  ]);
});

test("keeps input order for equal spans, omits unrelated and inverted dates", () => {
  const first = event("first", "2026-12-23");
  const second = event("second", "2026-12-23");
  const earlier = event("earlier", "2026-12-20");
  const invalid = event("inverted", "2026-12-25", "2026-12-22");
  const result = layoutWeek("2026-12-21", [earlier, first, second, invalid], 1);
  assert.deepEqual(result["2026-12-23"], { count: 2, hidden: 1, bars: [
    { entry: first, lane: 0, span: 1, continuesBefore: false, continuesAfter: false },
  ] });
  assert.deepEqual(result["2026-12-21"], { count: 0, hidden: 0, bars: [] });
  assert.deepEqual(layoutWeek("2026-12-21", [first], 0)["2026-12-23"], { count: 1, hidden: 1, bars: [] });
});

test("keeps zero-padded date keys at the calendar's lower edge and rolls across its upper edge", () => {
  assert.ok("0001-01-07" in layoutWeek("0001-01-01", [], 2));
  const last = event("last", "9999-12-31");
  const result = layoutWeek("9999-12-27", [last], 2);
  assert.equal(result["9999-12-31"].bars[0].entry, last);
  assert.deepEqual(Object.keys(result).slice(-2), ["10000-01-01", "10000-01-02"]);
  assert.deepEqual(layoutWeek("10000-01-03", [last], 2)["10000-01-03"], { count: 0, hidden: 0, bars: [] });
});
