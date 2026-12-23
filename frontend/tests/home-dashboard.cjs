// Offline production bundle: exercise only scoped data, no live service or credentials.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { chooseOption } = require("./radix-select.cjs");
const { assertContentBounds } = require("./screen-geometry.cjs");
const dist = path.resolve(process.env.BUILD_DIR ?? path.join(__dirname, "..", ".next"));
const origin = "https://dashboard.test";

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: "UTC" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(5500);
    await page.clock.setFixedTime(new Date("2026-12-22T15:30:00Z")); // KST: Wednesday 23rd
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "test-only"));
    const spaces = [
      { id:"personal", name:"나의 공간", kind:"personal", role:"owner" },
      { id:"guest", name:"협력 조직", kind:"organization", role:"guest" },
      { id:"team", name:"서비스팀", kind:"organization", role:"member" },
      { id:"empty", name:"새 프로젝트", kind:"organization", role:"owner" },
    ];
    const task = (id, title, start_date, due_date, extra = {}) => ({
      id, title, start_date, due_date, status:"open", priority:"normal", done:false, mine:true, visibility:"private", ...extra,
    });
    const tasks = [
      task("a", "결제 화면 검수 의견 정리", null, "2026-12-23", {priority:"high"}),
      task("b", "신규 가입 흐름 사용성 테스트", "2026-12-22", "2026-12-25", {status:"in_progress", mine:false}),
      task("c", "12월 운영 회의 자료 공유", "2026-12-23", null, {done:true, status:"done"}),
      task("d", "온보딩 안내 문구 확정", null, "2026-12-21"),
      task("e", "고객 인터뷰 질문지 전달", null, "2026-12-30"),
      task("f", "연간 지표 보고서 작성", null, "2026-12-31"),
      task("g", "지난주 공지", null, "2026-12-18", {done:true, status:"done"}),
      task("h", "서비스 도움말 목차 정리", null, null),
    ];
    const record = (kind, id, title, status, date = null) => ({ kind, id, title, status, date, body:null,
      mine:true, visibility:"private", legacy:false });
    const records = [
      record("summary","s1","디자인 리뷰와 개선 항목 정리","recorded","2026-12-22"),
      record("summary","s2","신규 결제 수단 연동 결과","recorded","2026-12-23"),
      record("summary","s3","고객 인터뷰 주요 의견","recorded","2026-12-18"),
      record("summary","s4","앞선 업무일지","recorded"),
      record("issue","i1","모바일에서 결제 완료 알림 누락","open","2026-12-21"),
      record("issue","i2","가입 인증 메일 발송 지연","in_progress","2026-12-22"),
      record("issue","i3","해결된 문제","resolved"),
      record("goal","g1","신규 가입 단계 간소화","active","2026-12-30"),
      record("goal","g2","온보딩 가이드 배포","achieved"),
      record("goal","g3","중단한 목표","dropped"),
    ];
    let denied = "", edits = 0;
    const searches = [];
    await page.route("**/*", route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const key = url.pathname;
      if (key.startsWith("/_next/static/")) return route.fulfill({path:path.join(dist, key.slice(7))});
      if (key === "/workspaces") return route.fulfill({path:path.join(dist,"server/app/workspaces.html"), contentType:"text/html; charset=utf-8"});
      if (!key.startsWith("/api/")) return route.fulfill({status:404});
      const reply = (json, status = 200) => route.fulfill({json, status});
      if (key === "/api/me") return reply({id:"self", name:"서윤", display_name:"서윤", role:"user", login_id:"me"});
      if (key === "/api/features") return reply({scm:{}, llm:{}, mcp:{}});
      if (key === "/api/workspaces") return reply(spaces);
      const [, , , id, resource] = key.split("/");
      if (resource === "search") {
        const q = url.searchParams.get("q");
        searches.push(q);
        if (denied === resource) return reply({}, 503);
        return reply({items: q === "결제" ? [records[1], records[4], {...tasks[0], kind:"task"}] : [], members:[]});
      }
      if (denied === resource) return reply({},403);
      if (key === "/api/workspaces/personal/tasks/a" && req.method() === "PATCH") {
        edits++;
        const {done} = req.postDataJSON();
        Object.assign(tasks[0], {done, status:done ? "done" : "open"});
        return reply(tasks[0]);
      }
      if (resource === "tasks") return reply(id === "personal" ? tasks :
        id === "team" ? [task("own","내 검토",null,"2026-12-24"), task("shared","공동 검토",null,"2026-12-24",{mine:false,visibility:"team"})] :
        id === "guest" ? [task("guest-task","공개 일정",null,"2026-12-24",{mine:false,visibility:"organization"})] : []);
      if (resource === "projects") return reply([]);
      if (resource === "records") return reply(id === "personal" ? records : id === "team" ? [
        record("issue","own-issue","내 이슈","open"), {...record("issue","other-issue","팀 이슈","open"),mine:false,visibility:"organization"},
      ] : []);
      errors.push(key);
      return reply({},404);
    });
    const button = name => page.getByRole("button",{name, exact:true});
    const section = name => page.getByRole("region",{name, exact:true});
    const link = title => page.getByRole("link",{name:title,exact:true});
    const agenda = section("선택한 날짜의 할 일");
    const open = () => page.goto(origin + "/workspaces");
    const capture = async name => {
      // The sidebar remounts after the mobile media query propagates to React.
      await sidebar.waitFor({ state: page.viewportSize().width >= 768 ? "visible" : "hidden" });
      await page.evaluate(() => document.fonts.ready);
      await assertContentBounds(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,
        name + "-" + page.viewportSize().width + ".png"), animations:"disabled", fullPage:true});
    };
    await open();
    const homeTabs = page.getByRole("tablist", {name:"홈 보기"});
    const tab = name => homeTabs.getByRole("tab", {name, exact:true});
    await tab("요약").waitFor();
    assert.equal(await tab("요약").getAttribute("aria-selected"),"true");
    await agenda.getByText(tasks[0].title).waitFor();
    assert.equal(await agenda.getByRole("checkbox").count(),3);
    await agenda.getByText("남은 2건", {exact:true}).waitFor();
    await agenda.getByText("완료한 일", {exact:true}).waitFor();
    assert.equal(await agenda.getByText("공유된 일", {exact:true}).count(),0);
    assert.equal(await section("마감 일정").getByText(tasks[1].title,{exact:true}).count(),0,
      "the same task should not be shown under both today's work and deadlines");
    assert.ok(await agenda.getByRole("checkbox",{name:/사용성 테스트/}).isDisabled());
    await section("마감 일정").getByText(tasks[3].title).waitFor();
    await section("마감 일정").getByText(tasks[4].title).waitFor();
    await section("마감 일정").getByRole("heading", {name:"날짜 미정 1건"}).waitFor();
    await section("마감 일정").getByRole("link", {name:tasks[7].title}).waitFor();
    assert.equal(await link(tasks[5].title).count(),0);
    assert.equal(await link(tasks[6].title).count(),0);
    const recent = section("최근 업무일지");
    await recent.getByText(records[0].title).waitFor();
    assert.deepEqual(await recent.locator("li a").allTextContents(), records.slice(0,4).map(record => record.title));
    await section("진행 중인 이슈").getByText(records[4].title).waitFor();
    await section("진행 중인 이슈").getByText(records[5].title).waitFor();
    assert.equal(await link(records[6].title).count(),0);
    const progress = page.getByRole("progressbar",{name:"목표 달성률"});
    assert.equal(await progress.getAttribute("aria-valuenow"),"50");
    assert.equal(await link("중단한 목표").count(),0);
    assert.equal(await link(records[4].title).getAttribute("href"),"/workspaces?space=personal&kind=issue&id=i1");
    const sidebar = page.getByRole("complementary", {name:"공간 메뉴"});
    await sidebar.getByText("Daymark", {exact:true}).waitFor();
    const collapse = sidebar.getByRole("button", {name:"사이드바 접기"});
    await collapse.click();
    await page.waitForFunction(() => document.querySelector("main").getBoundingClientRect().left === 64);
    await sidebar.getByRole("link", {name:"업무일지", exact:true}).waitFor();
    await sidebar.getByRole("button", {name:"사이드바 펼치기",expanded:false}).waitFor();
    if (process.env.SCREENSHOT_DIR) await page.screenshot({
      path:path.join(process.env.SCREENSHOT_DIR,"sidebar-compact-1440.png"), animations:"disabled",
    });
    await page.keyboard.press("Control+b");
    await page.waitForFunction(() => document.querySelector("main").getBoundingClientRect().left === 240);
    await collapse.waitFor();
    for (const width of [1440, 768, 360, 1920]) {
      await page.setViewportSize({width,height:900});
      await capture("overview");
    }
    const divider = page.locator('header .wm-frame [data-slot="separator"][data-orientation="vertical"]');
    assert.ok(await divider.evaluate(el => {
      const box = el.getBoundingClientRect(), frame = el.closest("header").getBoundingClientRect();
      return box.height === 20 && Math.abs((box.top + box.bottom - frame.top - frame.bottom) / 2) < 1;
    }), "navigation divider should sit on the action centerline");
    const dark = button("다크 모드로 전환");
    const light = button("라이트 모드로 전환");
    const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    assert.equal(await scheme(), "light");
    await page.emulateMedia({colorScheme:"dark"});
    await light.waitFor();
    assert.equal(await scheme(), "dark");
    await light.click();
    await page.reload();
    await dark.waitFor();
    assert.equal(await scheme(), "light", "explicit choice wins over system");
    await page.emulateMedia({colorScheme:"light"});
    await dark.press("Enter");
    await light.waitFor();
    await page.reload();
    await light.waitFor();
    assert.equal(await scheme(), "dark", "preference survives reload");
    await agenda.getByText(tasks[0].title).waitFor();
    await recent.getByText(records[0].title).waitFor();
    assert.ok(await page.getByRole("main").evaluate(el => {
      const stripe = getComputedStyle(el, "::before");
      return stripe.backgroundImage.includes("repeating-linear-gradient") &&
        stripe.borderBottomWidth === "1px" && getComputedStyle(el).getPropertyValue("--line").trim();
    }), "portfolio frame should use a thin ruled stripe");
    for (const width of [1920,1440,768,360,320]) {
      await page.setViewportSize({width,height:900});
      const toggle = await light.boundingBox();
      assert.ok(toggle && toggle.x >= 0 && toggle.x + toggle.width <= width);
      await capture("dark-overview");
    }
    await page.setViewportSize({width:1440,height:900});
    await button("기록 작성").click();
    const editor = page.getByRole("dialog",{name:"기록 작성"});
    await editor.waitFor();
    assert.equal(await editor.evaluate(el=>getComputedStyle(el).colorScheme), "dark");
    if (process.env.SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,"dark-dialog-1440.png"), animations:"disabled"});
    await page.keyboard.press("Escape");
    await editor.waitFor({state:"hidden"});
    // The workspace query runs on committed input, not intermediate Korean IME text.
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", {name:"공간 검색"});
    const query = palette.getByRole("combobox", {name:"검색어"});
    await query.press("Control+b");
    // The modal hides the sidebar from the accessibility tree while open.
    assert.equal(await page.locator('[data-slot="sidebar-trigger"]').getAttribute("aria-expanded"), "true");
    await query.dispatchEvent("compositionstart");
    await query.fill("결");
    await query.dispatchEvent("keydown", {key:"Enter", code:"Enter", isComposing:true});
    await page.waitForTimeout(300); // Longer than the search debounce.
    assert.deepEqual(searches, []);
    await query.fill("결제");
    denied = "search";
    await query.dispatchEvent("compositionend", {data:"결제"});
    await palette.getByRole("alert").waitFor();
    denied = "";
    await palette.getByRole("button", {name:"다시 시도"}).click();
    const choices = palette.getByRole("option");
    await choices.nth(2).waitFor();
    assert.deepEqual(searches, ["결제", "결제"]);
    await query.press("ArrowDown");
    await palette.getByRole("option", {name:/모바일에서 결제/,selected:true}).waitFor();
    for (const width of [360,1440]) {
      await page.setViewportSize({width,height:900});
      assert.ok(await palette.evaluate(el=>el.scrollWidth <= el.clientWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path:path.join(process.env.SCREENSHOT_DIR,"dark-search-" + width + ".png"), animations:"disabled",
      });
    }
    await query.fill("없는 항목");
    await palette.getByText("일치하는 업무가 없어요.").waitFor();
    assert.equal(await choices.count(),0);
    await query.fill(" ");
    await query.press("Escape");
    await button("공간 검색 열기").and(page.locator(":focus")).waitFor();
    assert.deepEqual(searches, ["결제", "결제", "없는 항목"]);
    await light.click();
    await dark.waitFor();
    assert.equal(await button("선택한 날에 할 일 추가").count(),0);
    await button("12월 24일 목요일").click();
    assert.equal(await agenda.getByRole("checkbox").count(),1);
    const dayCreate = button("선택한 날에 할 일 추가");
    await dayCreate.click();
    const dayComposer = page.getByRole("dialog",{name:"할 일 작성"});
    await dayComposer.waitFor();
    assert.equal(await dayComposer.getByLabel("시작일",{exact:true}).getAttribute("value"),"2026-12-24");
    await page.keyboard.press("Escape");
    await dayComposer.waitFor({state:"hidden"});
    await dayCreate.and(page.locator(":focus")).waitFor();
    await agenda.getByRole("link",{name:tasks[1].title}).click();
    await page.getByRole("dialog",{name:"할 일 상세"}).getByRole("heading",{name:tasks[1].title}).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", {name:"12월 24일 목요일", pressed:true}).waitFor();
    await page.getByRole("button", {name:"12월 24일 목요일",pressed:true}).waitFor();
    await button("12월 23일 수요일").click();
    const check = agenda.getByRole("checkbox",{name:/결제 화면/});
    await check.click();
    await agenda.getByRole("checkbox",{name:/결제 화면/,checked:true}).waitFor();
    assert.equal(edits,1);
    await agenda.getByText("남은 1건",{exact:true}).waitFor();
    await button("기록 작성").click();
    await page.getByRole("dialog",{name:"기록 작성"}).waitFor();
    await page.keyboard.press("Escape");
    await button("할 일 작성").click();
    await page.getByRole("dialog",{name:"할 일 작성"}).waitFor();
    await page.keyboard.press("Escape");
    await tab("요약").press("ArrowRight");
    await page.getByRole("tabpanel", {name:"전체 업무"}).waitFor();
    const feed = section("업무 기록 · 이슈 · 목표");
    await feed.getByRole("link", { name: records[0].title, exact: true }).waitFor();
    const row = feed.getByRole("listitem").first();
    assert.ok(await row.evaluate(el => {
      const style = getComputedStyle(el);
      return style.borderBottomWidth === "1px" && style.borderBottomColor !== "rgba(0, 0, 0, 0)";
    }), "record rows should be separated by a visible rule");
    await tab("요약").click();
    await agenda.waitFor();
    denied = "records";
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", {bubbles:true})));
    const recordError = section("기록 요약").getByRole("alert");
    await recordError.getByText("기록을 불러오지 못했어요.").waitFor();
    assert.equal(await link(records[4].title).count(),0);
    await agenda.waitFor();
    denied = "";
    await recordError.getByRole("button", { name: "다시 시도" }).click();
    await link(records[4].title).waitFor();
    await page.clock.setFixedTime(new Date("2026-12-23T15:01:00Z"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", {bubbles:true})));
    await page.getByRole("button",{name:"12월 24일 목요일", pressed:true}).waitFor();
    const scope = page.getByRole("combobox", {name:"조직 업무 요약 범위"});
    assert.equal(await scope.count(),0);
    await button("서비스팀").click();
    await scope.waitFor();
    await link("내 검토").waitFor();
    await link("공동 검토").waitFor();
    await chooseOption(scope, "shared");
    await link("팀 이슈").waitFor();
    assert.equal(await link("내 검토").count(),0);
    assert.equal(await link("내 이슈").count(),0);
    await chooseOption(scope, "mine");
    await link("내 검토").waitFor();
    await link("내 이슈").waitFor();
    assert.equal(await link("팀 이슈").count(),0);
    assert.equal(await link("공동 검토").count(),0);
    await button("협력 조직").click();
    await agenda.getByText("공개 일정").waitFor();
    assert.equal(await scope.count(),0);
    await agenda.getByText("공유된 일",{exact:true}).waitFor();
    assert.equal(await dayCreate.count(),0);
    assert.ok(await agenda.getByRole("checkbox").isDisabled());
    assert.equal(await button("할 일 작성").count(),0);
    assert.equal(await link(records[0].title).count(),0);
    await button("새 프로젝트").click();
    await agenda.getByText("이날 예정된 할 일이 없어요.").waitFor();
    await page.getByText("아직 작성한 업무일지가 없어요.").waitFor();
    await page.setViewportSize({width:1440,height:900});
    await capture("empty");
    assert.equal(await progress.count(),0);
    // Overflow belongs to each pane, never to the whole dashboard.
    for (let n = 0; n < 15; n++) {
      tasks.push(task("agenda-" + n, "할 일 " + n, null, "2026-12-24"));
      for (const [kind, status] of [["issue", "open"], ["goal", "active"], ["summary", "recorded"]]) {
        records.push(record(kind, kind + n, "반복 확인 " + n, status, "2026-12-24"));
      }
    }
    await open();
    await section("진행 중인 이슈").getByText("반복 확인 14").waitFor();
    for (const width of [1024, 1440]) {
      await page.setViewportSize({width, height: 800});
      await page.evaluate(() => document.fonts.ready);
      const panes = await page.evaluate(() => {
        const viewport = document.querySelector(".wm-page-scroll > [data-slot=scroll-area-viewport]");
        const areas = [...document.querySelectorAll(".wm-panel-scroll > [data-slot=scroll-area-viewport]")];
        const columns = [...document.querySelector(".wm-home-columns").children];
        for (const area of areas) area.scrollTop = 0;
        areas[0].scrollTop = 50;
        return {
          page: [document.documentElement.scrollHeight - innerHeight, viewport.scrollHeight - viewport.clientHeight],
          bottoms: columns.map(el => innerHeight - el.getBoundingClientRect().bottom),
          panes: areas.map(el => [el.clientHeight, el.scrollHeight, el.scrollTop]),
        };
      });
      assert.ok(panes.page.every(n => n <= 1) && panes.bottoms.every(n => Math.abs(n) <= 1), JSON.stringify(panes));
      assert.equal(panes.panes.length, 5);
      assert.ok(panes.panes.every(([client]) => client > 0), JSON.stringify(panes));
      assert.ok(panes.panes[0][2] > 0 && panes.panes.slice(1).every(row => row[2] === 0), JSON.stringify(panes));
      assert.ok(panes.panes.slice(2).every(([client, scroll]) => scroll > client), JSON.stringify(panes));
    }
    await page.setViewportSize({ width:1440, height:800 });
    await sidebar.getByRole("link", {name:"할 일", exact:true}).click();
    const list = page.locator(".wm-work-view .wm-collection > [data-slot=scroll-area-viewport]");
    await list.waitFor();
    const listBounds = await list.evaluate(el => {
      const outer = el.closest(".wm-page-scroll").firstElementChild;
      el.scrollTop = 100;
      return [el.scrollTop, outer.scrollTop, outer.scrollHeight - outer.clientHeight];
    });
    assert.deepEqual(listBounds, [100,0,0], "task list must scroll without moving filters");
    const middle = list.getByRole("link", { name:"할 일 8", exact:true });
    await middle.scrollIntoViewIfNeeded();
    await middle.focus();
    const priorOffset = await list.evaluate(el => el.scrollTop);
    assert.ok(priorOffset > 0);
    await middle.press("Enter");
    const detail = page.getByRole("dialog", { name:"할 일 상세" });
    await detail.getByRole("heading", { name:"할 일 8" }).waitFor();
    await page.keyboard.press("Escape");
    await middle.and(page.locator(":focus")).waitFor();
    assert.equal(await list.evaluate(el => el.scrollTop), priorOffset, "must return to the same row and scroll offset");
    assert.deepEqual(errors,[]);
    console.log("Home dashboard: Korean dates, agenda and deadlines, goal progress, activity, navigation, roles, errors, responsive layout passed.");
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode=1; });
