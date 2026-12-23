// Isolated browser checks against the production build; all rows are synthetic.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { chooseOption } = require("./radix-select.cjs");

const dist = path.resolve(process.env.BUILD_DIR ?? path.join(__dirname, "..", ".next"));
const origin = "https://project-flow.test";
const overview = origin + "/workspaces?space=team&view=projects&project=alpha";

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width:360, height:820 }, timezoneId:"UTC" });
    await page.clock.setFixedTime(new Date("2026-12-22T15:30:00Z"));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "test-only"));
    page.setDefaultTimeout(6500);
    const longTitle = "중복신청차단화면권한점검".repeat(5);
    const projects = [
      { id:"alpha", name:longTitle, user_ids:["self"], status:"active", start_date:"2026-12-12", due_date:"2026-12-31", description:"신청 화면 개선과 연결된 업무입니다." },
      { id:"beta", name:"완료된 프로젝트", user_ids:[], status:"completed" },
    ];
    const common = { mine:true, visibility:"private", links:[], collection_id:"alpha", activity_at:"2026-12-21T03:00:00Z" };
    const tasks = [
      { ...common, id:"overdue", title:"기한이 지난 업무", done:false, priority:"normal", status:"open", due_date:"2026-12-22", start_date:null },
      { ...common, id:"today", title:"오늘 마감 업무", links:[{kind:"issue",id:"open",title:"해결이 필요한 이슈"}], done:false, priority:"normal", status:"in_progress", due_date:"2026-12-23", start_date:null },
      { ...common, id:"later", title:"다음 달 업무", done:false, priority:"normal", status:"open", due_date:"2027-01-05", start_date:null },
      { ...common, id:"done", title:"완료한 업무", done:true, priority:"normal", status:"done", due_date:"2026-12-22", start_date:null, completed_at:"2026-12-22T15:25:00Z" },
      { ...common, id:"unrelated", title:"다른 프로젝트의 업무", collection_id:"beta", done:false, priority:"normal", status:"open", due_date:"2026-12-23", start_date:null },
    ];
    const records = [
      { ...common, id:"open", kind:"issue", title:"해결이 필요한 이슈", body:"긴이슈내용을확인합니다".repeat(500), date:null, status:"open" },
      { ...common, id:"fixed", kind:"issue", title:"이미 해결한 이슈", body:null, date:null, status:"resolved", completed_at:"2026-12-22T15:01:00Z" },
    ];
    const errors = [], calls = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      const key = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (key.startsWith("/_next/static/")) return route.fulfill({ path:path.join(dist, key.slice(7)) });
      if (key === "/workspaces") return route.fulfill({ path:path.join(dist, "server/app/workspaces.html"), contentType:"text/html; charset=utf-8" });
      const reply = (json, status = 200) => route.fulfill({ json, status });
      calls.push(key);
      if (key === "/api/me") return reply({ id:"self", name:"서윤", display_name:"서윤", role:"user", login_id:"me" });
      if (key === "/api/features") return reply({ scm:{}, llm:{}, mcp:{} });
      if (key === "/api/workspaces") return reply([
        { id:"personal", name:"나의 공간", kind:"personal", role:"owner" },
        { id:"team", name:"검증 조직", kind:"organization", role:"owner" },
      ]);
      if (key === "/api/workspaces/team/projects") return reply(projects);
      if (key === "/api/workspaces/team/tasks") return reply(tasks);
      if (key === "/api/workspaces/team/records") return reply(records);
      if (key === "/api/workspaces/team/members") return reply([{ user_id:"self", name:"서윤", role:"owner" }]);
      return reply([], key.startsWith("/api/") ? 200 : 404);
    });

    await page.goto(origin + "/workspaces?space=team&view=projects");
    const filter = page.getByRole("combobox", { name:"프로젝트 상태 필터" });
    await chooseOption(filter, "completed");
    assert.equal(await page.getByRole("link", { name:longTitle, exact:true }).count(), 0);
    await page.getByRole("link", { name:"완료된 프로젝트", exact:true }).click();
    await page.getByText("프로젝트에 참여하면 공개 범위에 따라 업무를 볼 수 있어요.").waitFor();
    assert.ok(!calls.includes("/api/workspaces/team/records") && !calls.includes("/api/workspaces/team/tasks"));
    await page.getByRole("link", { name:"구성원 관리", exact:true }).click();
    await page.getByText("아직 참여 중인 구성원이 없어요.").waitFor();

    await page.goto(overview);
    const progress = page.getByRole("region", { name:"진행 현황" });
    await progress.getByRole("link", { name:"오늘 마감 업무" }).waitFor();
    assert.deepEqual(await progress.getByRole("list").first().getByRole("link").allTextContents(),
      ["기한이 지난 업무기한 지남 · 2026-12-22", "오늘 마감 업무오늘 마감"]);
    assert.equal(await progress.getByRole("progressbar").getAttribute("aria-valuenow"), "25");
    await progress.getByRole("link", { name:"해결이 필요한 이슈" }).waitFor();
    assert.equal(await progress.getByRole("link", { name:"이미 해결한 이슈" }).count(), 0);

    const recent = page.getByRole("region", { name:"최근 활동" });
    await recent.getByRole("link", { name:/완료한 업무/ }).waitFor();
    assert.match(await recent.getByRole("link").first().innerText(), /완료한 업무/);
    assert.equal(await page.getByText("다른 프로젝트의 업무").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await progress.getByRole("link", { name:"이슈 전체" }).click();
    await page.waitForURL(overview + "&tab=issues");
    const nav = page.getByRole("navigation", { name:"프로젝트 메뉴" });
    await nav.getByRole("link", { name:"이슈", exact:true }).and(page.locator('[aria-current="page"]')).waitFor();
    await nav.getByRole("link", { name:"개요", exact:true }).click();
    const dueLink = progress.getByRole("link", { name:"오늘 마감 업무" });
    assert.equal(await dueLink.getAttribute("href"), "/workspaces?space=team&kind=task&id=today");
    const task = page.getByRole("dialog", { name:"할 일 상세" });
    const issue = page.getByRole("dialog", { name:"이슈 상세" });
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({width, height:780});
      await dueLink.focus();
      await dueLink.press("Enter");
      await task.getByRole("heading", {name:"오늘 마감 업무"}).waitFor();
      await task.getByRole("link", {name:"이슈: 해결이 필요한 이슈"}).click();
      const body = issue.locator('[data-slot="scroll-area-viewport"]').first();
      await issue.getByRole("heading", {name:"해결이 필요한 이슈"}).waitFor();
      assert.ok(await body.evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth <= node.clientWidth + 1), "detail should scroll vertically, never sideways " + width);
      await page.goBack();
      await task.getByRole("heading", {name:"오늘 마감 업무"}).waitFor();
      await page.goForward();
      await issue.waitFor();
      await page.keyboard.press("Escape");
      await page.waitForURL(overview);
      await dueLink.and(page.locator(":focus")).waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
    }
    assert.deepEqual(errors, []);
    console.log("Project UX: status filter, safe non-participant state, task progress, cutoff in KST, activity order, source links and mobile geometry passed.");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
