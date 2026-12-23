const { assertContentBounds } = require("./screen-geometry.cjs");
// Exercise the production bundle against isolated responses, never a running installation.
const assert = require("node:assert/strict");
const { respondToConfirmation } = require("./confirm-dialog.cjs");
const { chooseOption } = require("./radix-select.cjs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = "https://legacy.test";
const dist = path.resolve(process.env.BUILD_DIR || path.join(__dirname, "..", ".next"));
const stamp = "2026-12-17T02:00:00Z";

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    const off = { enabled: false, configured: false, connected: false, can_manage: false };
    const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    const data = {
      issues: [{id:"issues0", title:"이슈 테스트", status:"open", priority:"medium", created_at:stamp, opened_at:stamp}],
      summaries: [{id:"summaries0", title:"업무 테스트", summary:"업무 본문", work_date:today, created_at:stamp}],
      goals: [{id:"goals0", title:"목표 테스트", status:"active", created_at:stamp}],
    };
    const calendarRecord = {id:"calendar-edit", title:"달력 편집 업무", summary:"기록 본문", created_at:stamp};
    let recipients = [];
    const comments = [];
    const periods = [];
    let connected = false;
    let links = [];
    let denyEdit = false;
    let denyCalendar = false;
    let denyReceived = false;
    let failResolve = false;
    let resolved = false;
    let revoked = false;
    let denyLinks = false;
    let goalShareRequests = 0;
    let delayGoalShares;
    const scmLinks = { links: [], "item-links": [] };
    let failGitCandidates = false;
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "offline-only"));
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) {
        return route.fulfill({ path: path.join(dist, url.pathname.slice(7)) });
      }
      if (url.pathname === "/dashboard") {
        return route.fulfill({ path: path.join(dist, "server/app/dashboard.html"), contentType: "text/html; charset=utf-8" });
      }
      const reply = (json, status = 200) => route.fulfill({ json, status });
      if (!url.pathname.startsWith("/api/")) return reply({}, 404);
      const api = url.pathname.slice(5);
      if (api === "workspaces") return reply([{id:"personal",kind:"personal",name:"나의 공간",role:"owner",has_archive:true}]);
      const [name, id, action] = api.split("/");
      const body = request.postDataJSON();
      const method = request.method();
      if (api === "me") return reply({ id: "self", name: "나", display_name: "나", role: "user" });
      if (api === "features") return reply({ scm: connected ? { ...off, enabled: true, configured: true, connected: true } : off, llm: off, mcp: off });
      if (api === "me/work") {
        periods.push(url.searchParams.get("period"));
        if (denyCalendar) return reply({}, 403);
        const work_date = url.searchParams.get("date");
        return reply({ summaries: [{id:"calendar", summary:"달력 본문", created_at:stamp, title:"달력 테스트", work_date},
          ...(!calendarRecord.deleted ? [{...calendarRecord, work_date}] : []),
          ...data.summaries.filter(row => row.work_date === work_date)], issues: [], goals: [] });
      }
      if (api === "me/scm/repos") return reply({items: [{project_id: "42", path: "team/example"}]});
      if (name === "me" && id === "scm" && Object.hasOwn(scmLinks, action)) {
        if (method === "POST") {
          assert.deepEqual(body, {kind:"goal", item_id:"goals0", project_id:"42",
            ...(action === "item-links" ? {target_type:"issue", target_iid:7} : {})});
          const row = {...body, link_id:"scm-link", path:"team/example", title:"테스트 Git 이슈", web_url:"javascript:void(0)"};
          scmLinks[action] = [row];
          return reply(row, 201);
        }
        if (method === "DELETE") {
          assert.equal(api, "me/scm/" + action + "/scm-link");
          scmLinks[action] = [];
          return route.fulfill({status:204});
        }
        return reply({items:scmLinks[action]});
      }
      if (api === "me/scm/issues") return failGitCandidates ? reply({}, 502) : reply({items: [{iid: 7, title: "테스트 Git 이슈"}]});
      if (api === "me/scm/milestones") return reply({items: []});
      if (api === "me/notifications/unread_count") return reply({ count: 0 });
      if (api === "favorites") return reply({ items: url.searchParams.get("kind") === "goal"
        ? [{ id: "shared-goal", title: "즐겨찾은 공유 목표", status: "active", owner_name: "동료" }] : [] });
      if (name === "links") {
        if (denyLinks) return reply({}, 403);
        if (method === "POST") {
          assert.deepEqual(body, {a_kind:"goal", a_id:"goals0", b_kind:"issue", b_id:"issues0"});
          links = [{link_id:"relation", kind:"issue", id:"issues0", label:"관련 이슈"}];
        }
        if (method === "DELETE") {
          assert.equal(id, "relation");
          links = [];
          return route.fulfill({status:204});
        }
        return reply(links);
      }
      if (api === "shares/received" && denyReceived) return reply({}, 403);
      if (api === "issues/received/resolve" && method === "POST") {
        assert.equal(body.resolution, "처리 완료");
        if (failResolve) return reply({}, 503);
        resolved = true;
        return reply({status:"resolved"});
      }
      if (api === "shares/outgoing" && method === "DELETE") {
        revoked = true;
        return route.fulfill({status:204});
      }
      if (api === "shares/received" && url.searchParams.get("kind") === "goal") {
        goalShareRequests++;
        if (delayGoalShares) {
          const pending = delayGoalShares;
          delayGoalShares = undefined;
          return pending.then(() => reply([{ id: "stale-goal", share_id: "stale", title: "이전 응답의 목표",
            status: "active", owner_name: "동료" }])).catch(() => { /* request was cancelled */ });
        }
        return reply([{ id: "shared-goal", share_id: "fresh", title: "최신 공유 목표",
          status: "active", owner_name: "동료" }]);
      }
      if (api === "shares/received") return reply(!resolved && url.searchParams.get("kind") === "issue"
        ? [{id:"received", share_id:"incoming", owner_name:"동료", title:"받은 테스트", status:"open"}] : []);
      if (api === "shares/mine") return reply(revoked ? [] : [{id:"out", kind:"goal", title:"보낸 테스트", status:"active",
        recipients:[{share_id:"outgoing", name:"동료", hidden:false}]}]);
      if (api === "users/search") return reply([{ id: "peer", display_name: "동료" }]);
      if (name === "shares") {
        if (method === "DELETE") {
          assert.equal(id, "grant");
          recipients = [];
          return route.fulfill({ status: 204 });
        }
        if (method === "POST") {
          assert.equal(body.recipient_id, "peer");
          recipients = [{ user_id: "peer", share_id: "grant", display_name: "동료" }];
        }
        return reply(recipients);
      }
      if (name === "comments") {
        if (method === "POST") {
          comments.push({ ...body, id: "comment", author_name: "나", created_at: stamp });
          return reply(comments.at(-1), 201);
        }
        return reply({ items: comments.filter(c => c.item_id === url.searchParams.get("item_id")) });
      }
      if (Object.hasOwn(data, name)) {
        const rows = data[name];
        if (id === "counts") return reply({ open: rows.length, active: rows.length, done: 0, shared: 0, resolved: 0 });
        if (!id && method === "GET") return reply({ items: rows, next_cursor: null });
        if (!id && method === "POST") {
          errors.push("Unexpected archive creation: " + name);
          return reply({}, 405);
        }
        const calendar = name === "summaries" && id === calendarRecord.id;
        const row = calendar ? calendarRecord : rows.find(item => item.id === id);
        if (row && method === "DELETE") {
          if (calendar) calendarRecord.deleted = true;
          else rows.splice(rows.indexOf(row), 1);
          return route.fulfill({status:204});
        }
        if (row && method === "PUT" && denyEdit) return reply({ detail: "저장 실패" }, 409);
        if (row && method === "PUT") return reply(Object.assign(row, body));
        if (row && action === "resolve") return reply(Object.assign(row, body, { status: "resolved" }));
        if (row && action === "complete") return reply(Object.assign(row, body, { status: "achieved" }));
      }
      errors.push(method + " " + api);
      return reply({}, 404);
    });

    const button = (root, name) => root.getByRole("button", { name, exact: true });
    const region = name => page.getByRole("region", { name, exact: true });
    const field = (root, name) => root.getByLabel(name, { exact: true });
    async function responsive(tab, modal = false) {
      for (const width of tab === "month" ? [360, 768, 1440, 1920] : [360, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tab + " overflow " + width);
        if (tab === "month") {
          await assertContentBounds(page);
          const grid = region("업무 캘린더").getByRole("grid");
          const geometry = await grid.evaluate(el => {
            const panel = el.closest('[data-slot="calendar"]');
            const css = getComputedStyle(panel);
            const box = panel.getBoundingClientRect();
            const headings = [...el.querySelectorAll("thead th")].map(cell => cell.getBoundingClientRect());
            const cells = [...el.querySelectorAll("tbody tr:first-child button[data-schedule-date]")].map(button => button.getBoundingClientRect());
            return {
              usable: panel.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
              width: el.getBoundingClientRect().width,
              centerOffset: Math.abs((headings[0].left + headings.at(-1).right - box.left - box.right) / 2),
              aligned: cells.length === 7 && cells.every((day, i) =>
                Math.abs(day.left + day.width / 2 - headings[i].left - headings[i].width / 2) < 1),
            };
          });
          assert.ok(Math.abs(geometry.width - geometry.usable) <= 1 && geometry.centerOffset <= 1 && geometry.aligned,
            "month must fill its panel with seven aligned columns at " + width + ": " + JSON.stringify(geometry));
        }
        if (process.env.SCREENSHOT_DIR) await page.screenshot({
          path: path.join(process.env.SCREENSHOT_DIR, tab + "-" + width + ".png"), fullPage: !modal, animations: "disabled",
        });
      }
      await page.setViewportSize({ width: 360, height: 900 });
    }
    for (const [tab, label, titleLabel] of [
      ["summaries", "업무", "제목 (선택)"], ["issues", "이슈", "이슈 제목"], ["goals", "목표", "목표 제목"],
    ]) {
      await page.goto(origin + "/dashboard?tab=" + tab);
      if (tab === "summaries") {
        await page.setViewportSize({ width: 360, height: 900 });
        const trigger = button(page, "메뉴 열기");
        await trigger.click();
        const navigation = page.getByRole("dialog", { name: "공간 메뉴", exact: true });
        await navigation.locator('[aria-current="page"]').waitFor();
        if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, "legacy-menu-360.png"), animations: "disabled" });
        await page.keyboard.press("Escape");
        await trigger.and(page.locator(":focus")).waitFor();
        await trigger.click();
        await navigation.locator('[aria-current="page"]').click();
        await navigation.waitFor({ state: "hidden" });
        await page.locator("main h1:focus").waitFor();
      }
      const title = label + " 테스트";
      const summary = tab === "summaries";
      assert.equal(await button(page, "새 " + label).count(), 0);
      const writeView = summary ? "journal" : tab;
      const writeLabel = summary ? "업무일지" : label;
      await page.getByRole("link", {name:writeLabel + " 작성 화면으로 이동",exact:true}).waitFor();
      assert.equal(await page.getByRole("link", {name:writeLabel + " 작성 화면으로 이동",exact:true}).getAttribute("href"),
        "/workspaces?view=" + writeView);
      const list = region(label + " 목록");
      await (summary ? list.getByRole("button", { name: new RegExp(title) }) : button(list, title)).click();
      const detail = region(label + " 상세");
      const editButton = button(detail, "수정");
      const edit = page.getByRole("dialog", { name: label + " 수정", exact: true });
      await editButton.focus();
      const position = () => page.evaluate(() => [location.href, scrollY, document.documentElement.scrollHeight]);
      const before = await position();
      await editButton.press("Enter");
      const input = field(edit, titleLabel);
      await input.and(page.locator(":focus")).waitFor();
      assert.deepEqual(await position(), before);
      await input.fill("취소할 변경");
      await page.keyboard.press("Escape");
      await editButton.and(page.locator(":focus")).waitFor();
      await editButton.click();
      assert.equal(await input.inputValue(), title);
      const updated = title + " 수정";
      await input.fill(updated);
      for (const width of [360, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await edit.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientWidth <= innerWidth));
        if (process.env.SCREENSHOT_DIR) await page.screenshot({
          path: path.join(process.env.SCREENSHOT_DIR, tab + "-edit-" + width + ".png"), animations: "disabled",
        });
      }
      await page.setViewportSize({ width: 360, height: 900 });
      denyEdit = true;
      await button(edit, "저장").click();
      await edit.getByRole("alert").waitFor();
      assert.equal(await input.inputValue(), updated);
      assert.equal(data[tab][0].title, title);
      denyEdit = false;
      await button(edit, "저장").click();
      await edit.waitFor({ state: "hidden" });
      await editButton.and(page.locator(":focus")).waitFor();
      await detail.getByRole("heading", { name: updated, exact: true }).waitFor();
      assert.equal(data[tab][0].title, updated);
      const openComments = button(detail, "댓글 열기");
      const thread = page.getByRole("dialog", { name: "댓글", exact: true });
      const comment = field(thread, "댓글 내용");
      await openComments.click();
      await comment.and(page.locator(":focus")).waitFor();
      await comment.fill(label + " 의견");
      await page.keyboard.press("Escape");
      await openComments.and(page.locator(":focus")).waitFor();
      await openComments.click();
      assert.equal(await comment.inputValue(), label + " 의견");
      await button(thread, "댓글 등록").and(page.locator(":enabled")).waitFor();
      if (summary) await comment.press("Enter");
      else await button(thread, "댓글 등록").click();
      await thread.getByText(label + " 의견", { exact: true }).waitFor();
      if (summary) await responsive("legacy-comments", true);
      await button(thread, "댓글 닫기").click();
      await openComments.and(page.locator(":focus")).waitFor();
      await button(detail, "공유").click();
      const dialog = page.getByRole("dialog", { name: "공유 대상 관리" });
      await field(dialog, "사용자 이름 검색").fill("동료");
      await button(dialog, "동료에게 공유").click();
      await button(dialog, "동료 공유 해제").click();
      await dialog.getByText("공유를 해제했어요.").waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await responsive(tab);
      if (!summary) {
        for (const action of [tab === "issues" ? "해결" : "달성", "삭제"]) {
          const trigger = button(detail, action);
          await trigger.click();
          const confirmation = page.getByRole("dialog", { name: label + " " + action + " 확인", exact: true });
          const initial = action === "삭제" ? button(confirmation, "취소") : confirmation.getByRole("textbox");
          await initial.and(page.locator(":focus")).waitFor();
          await page.keyboard.press("Escape");
          await trigger.and(page.locator(":focus")).waitFor();
          assert.equal(data[tab][0].title, updated);
        }
      }
      if (summary) {
        const deleteRecord = button(detail, "삭제");
        await deleteRecord.click();
        await respondToConfirmation(page, /이 업무 항목을 삭제할까요/, { cancel: true });
        await deleteRecord.and(page.locator(":focus")).waitFor();
        assert.equal(data.summaries[0]?.title, updated);
        await deleteRecord.click();
        await respondToConfirmation(page, /이 업무 항목을 삭제할까요/);
        await list.getByRole("button", { name: new RegExp(updated) }).waitFor({ state: "hidden" });
        assert.equal(data.summaries.length, 0);
      }
    }
    await page.goto(origin + "/dashboard?tab=workspace");
    const writeJournal = page.getByRole("link", {name:"업무일지 작성 화면으로 이동",exact:true});
    await writeJournal.waitFor();
    assert.equal(await writeJournal.getAttribute("href"), "/workspaces?view=calendar&mode=journal");
    assert.equal(await button(page, "+ 업무 추가").count(), 0);
    await responsive("month");
    for (const mode of ["주", "일"]) {
      const loaded = page.waitForResponse(r => r.url().includes("/api/me/work?period=" + (mode === "주" ? "weekly" : "daily")));
      await page.getByRole("radiogroup", {name:"보기 단위"}).getByRole("radio", {name:mode, exact:true}).click();
      await loaded;
    }
    assert.deepEqual([...new Set(periods)], ["monthly", "weekly", "daily"]);
    await page.getByText("달력 테스트", {exact:true}).first().waitFor();
    await responsive("day");
    const detailLink = page.getByRole("article").filter({hasText:"달력 테스트"}).getByRole("button", {name:"달력 테스트",exact:true});
    await detailLink.click();
    await page.getByRole("dialog", {name:"업무 상세"}).getByText("달력 본문").waitFor();
    await page.keyboard.press("Escape");
    await detailLink.and(page.locator(":focus")).waitFor();
    const added = page.getByRole("article").filter({hasText:"달력 편집 업무"});
    await button(added, "수정").click();
    await page.getByRole("dialog", { name: "업무 수정" }).getByPlaceholder("제목(선택)").fill("달력 변경 업무");
    await button(page, "수정 저장").click();
    const edited = page.getByRole("article").filter({hasText:"달력 변경 업무"});
    const deleteSummary = button(edited, "삭제");
    await deleteSummary.click();
    await respondToConfirmation(page, /이 업무 요약을 삭제할까요/, { cancel: true });
    await deleteSummary.and(page.locator(":focus")).waitFor();
    const deleted = page.waitForResponse(r => r.request().method() === "DELETE" && r.status() === 204);
    await deleteSummary.click();
    await respondToConfirmation(page, /이 업무 요약을 삭제할까요/);
    await deleted;
    await edited.waitFor({state:"hidden"});
    await page.getByText("달력 테스트", {exact:true}).waitFor();
    denyCalendar = true;
    const forbidden = page.waitForResponse(r => r.url().includes("/api/me/work") && r.status() === 403);
    await button(page, "다음 기간").click();
    await forbidden;
    await page.getByText("캘린더를 볼 수 없어요.").waitFor();
    assert.equal(await page.getByText("달력 테스트", {exact:true}).count(), 0);
    await page.goto(origin + "/dashboard?tab=collab");
    await page.getByText("받은 테스트", {exact:true}).first().click();
    await button(page,"숨기기").waitFor();
    await responsive("collab");
    denyReceived = true;
    await button(page, "새로고침").click();
    await page.getByText(/받은 일을 불러오지 못했어요/).waitFor();
    assert.equal(await page.getByText("받은 테스트", {exact:true}).count(), 0);
    assert.equal(await page.getByRole("button", {name:/받은 일.*1/}).count(), 0);
    denyReceived = false;
    await button(page, "새로고침").click();
    await button(region("협업 목록"), "받은 테스트").click();
    const resolveTrigger = button(region("협업 상세"), "해결");
    const resolutionDialog = page.getByRole("dialog", { name: "이슈 해결", exact: true });
    const resolutionInput = field(resolutionDialog, "해결 내용");
    await resolveTrigger.click();
    await resolutionInput.and(page.locator(":focus")).waitFor();
    assert.ok(await button(resolutionDialog, "해결 확인").isDisabled());
    await page.keyboard.press("Escape");
    await resolveTrigger.and(page.locator(":focus")).waitFor();
    assert.equal(resolved, false);
    await resolveTrigger.click();
    await resolutionInput.fill("처리 완료");
    failResolve = true;
    await button(resolutionDialog, "해결 확인").click();
    await resolutionDialog.getByRole("alert").getByText(/변경을 저장하지 못했어요/).waitFor();
    assert.equal(await resolutionInput.inputValue(), "처리 완료");
    assert.equal(resolved, false);
    await responsive("collab-resolution", true);
    failResolve = false;
    await button(resolutionDialog, "해결 확인").click();
    await resolutionDialog.waitFor({ state: "hidden" });
    await button(region("협업 목록"), "받은 테스트").waitFor({state:"hidden"});
    assert.ok(resolved);
    await page.getByRole("button", {name:/보낸 일/}).click();
    await button(region("협업 목록"), "보낸 테스트").click();
    const revokeTrigger = button(region("협업 상세"), "공유 해제");
    const revokeDialog = page.getByRole("alertdialog", { name: "공유 해제", exact: true });
    await revokeTrigger.click();
    await button(revokeDialog, "취소").and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await revokeTrigger.and(page.locator(":focus")).waitFor();
    assert.equal(revoked, false);
    await revokeTrigger.click();
    await button(revokeDialog, "공유 해제 확인").click();
    await revokeDialog.waitFor({ state: "hidden" });
    await page.getByText("공유를 해제했어요.").waitFor();
    assert.ok(revoked);
    connected = true;
    await page.goto(origin + "/dashboard?tab=goals");
    const requestBeforeSwitch = goalShareRequests;
    let releaseOldGoalShares;
    delayGoalShares = new Promise(resolve => { releaseOldGoalShares = resolve; });
    const oldGoalShares = page.waitForRequest(request => request.url().includes("/shares/received?kind=goal"));
    try {
      await page.getByRole("radio", { name: /^공유받음 \d+/ }).click();
      await oldGoalShares;
      await page.getByRole("radio", { name: /^진행 \d+/ }).click();
      await page.getByRole("button", { name: /즐겨찾은 공유 목표/ }).click();
      await region("목표 상세").getByText("최신 공유 목표", { exact: true }).waitFor();
      assert.equal(goalShareRequests - requestBeforeSwitch, 2, "shared favorite must fetch once");
    } finally {
      releaseOldGoalShares();
    }
    assert.equal(await page.getByText("이전 응답의 목표", { exact: true }).count(), 0);
    await page.getByRole("radio", { name: /^진행 \d+/ }).click();
    await button(region("목표 목록"), "목표 테스트 수정").click();
    const goal = region("목표 상세");
    const addLink = button(goal, "업무 연결");
    const picker = page.getByRole("dialog", {name:"업무 연결", exact:true});
    const search = picker.getByRole("combobox", { name:"업무 검색" });
    await addLink.click();
    await search.and(page.locator(":focus")).fill("없는 업무");
    await picker.getByText("검색 결과가 없어요.").waitFor();
    await page.keyboard.press("Escape");
    await addLink.and(page.locator(":focus")).click();
    await search.fill("이슈 테스트");
    await search.press("Enter");
    await button(picker, "연결").click();
    await goal.getByText(/관련 이슈/).waitFor();
    await button(goal, "관련 이슈 연결 해제").click();
    await goal.getByText(/관련 이슈/).waitFor({state:"hidden"});
    await addLink.click();
    await picker.getByRole("option", { name: /이슈 테스트/ }).click();
    await button(picker, "연결").click();
    await picker.waitFor({state:"hidden"});
    denyLinks = true;
    await button(goal, "관련 이슈 연결 해제").click();
    await goal.getByText("연결을 해제하지 못했어요.").waitFor();
    assert.equal(await goal.getByText(/관련 이슈/).count(), 0);
    denyLinks = false;
    await button(goal, "다시 시도").click();
    await button(goal, "관련 이슈 연결 해제").waitFor();
    const addRepo = button(goal, "저장소 추가");
    const repoDialog = page.getByRole("dialog", { name: "저장소 연결" });
    await addRepo.click();
    const repoSearch = repoDialog.getByRole("combobox", { name: "저장소 검색" });
    await repoSearch.and(page.locator(":focus")).waitFor();
    await repoSearch.fill("일치하지 않는 이름");
    await repoDialog.getByText("검색 결과가 없어요.").waitFor();
    await page.keyboard.press("Escape");
    await addRepo.and(page.locator(":focus")).click();
    await repoSearch.fill("example");
    await repoDialog.getByRole("option", { name: "team/example" }).waitFor();
    await repoSearch.press("ArrowDown");
    await repoSearch.press("Enter");
    await repoSearch.fill("새 검색");
    assert.ok(await button(repoDialog, "연결").isDisabled());
    await repoSearch.fill("example");
    await repoSearch.press("Enter");
    await button(repoDialog, "연결").click();
    const removeRepo = region("저장소 연결").getByRole("button", {name:/연결 해제/});
    await removeRepo.waitFor();
    await addRepo.and(page.locator(":focus")).click();
    await repoDialog.locator('[data-slot="empty"]').getByText("연결할 저장소가 없어요.").waitFor();
    await page.keyboard.press("Escape");
    const addGit = button(goal, "Git 항목 추가");
    const gitDialog = page.getByRole("dialog", { name: "Git 이슈·마일스톤 연결" });
    failGitCandidates = true;
    await addGit.click();
    await gitDialog.getByRole("alert").getByText("Git 항목을 불러오지 못했어요.").waitFor();
    failGitCandidates = false;
    await button(gitDialog, "다시 시도").click();
    const gitSearch = gitDialog.getByRole("combobox", { name: "Git 항목 검색" });
    await gitSearch.waitFor();
    await chooseOption(gitDialog.getByLabel("연결 유형"), "milestone");
    await gitDialog.locator('[data-slot="empty"]').getByText("연결할 Git 항목이 없어요.").waitFor();
    await chooseOption(gitDialog.getByLabel("연결 유형"), "issue");
    await gitSearch.fill("#7");
    await gitDialog.getByRole("option", { name: "#7 테스트 Git 이슈" }).click();
    await responsive("scm-picker", true);
    const gitDialogBox = await gitDialog.boundingBox();
    assert.ok(gitDialogBox && gitDialogBox.x >= 0 && gitDialogBox.x + gitDialogBox.width <= 360, "Git picker should fit on mobile");
    await button(gitDialog, "연결").click();
    const removeGit = region("Git 연결").getByRole("button", {name:/연결 해제/});
    await removeGit.waitFor();
    assert.equal(await goal.locator('a[href^="javascript:"]').count(), 0);
    await removeGit.click();
    await removeGit.waitFor({state:"hidden"});
    await removeRepo.click();
    await removeRepo.waitFor({state:"hidden"});
    assert.deepEqual(scmLinks, { links: [], "item-links": [] });
    assert.deepEqual(errors, []);
    console.log("Legacy work, calendar, collaboration, relations, SCM, access denial and responsive checks passed.");
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
