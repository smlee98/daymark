// Set BUILD_DIR to a prerendered .next directory to run without a Next.js server.
// All /api requests are mocked; the test never signs into an actual account.
const assert = require("node:assert/strict");
const { respondToConfirmation } = require("./confirm-dialog.cjs");
const { chooseOption, selectedValue, selectOption } = require("./radix-select.cjs");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.setDefaultTimeout(8000);
    const calls = [];
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "test-only"));
    const active = { enabled: true, configured: true, connected: true, can_manage: true };
    const off = { enabled: false, configured: false, connected: false, can_manage: false };
    let features = { scm: active, llm: active, mcp: off, public_api_url: null };
    let modelFailure = true;
    let promptFailure = false;
    let savedPrompt = "";
    let sharesUnavailable = true;
    let accountOffline = false;
    let role = "root";
    let provider = "gitlab";
    let url = "https://git.example.org";
    const movedIssue = "028bc790-6e44-4015-9625-d13ccf71f498";
    const unmovedGoal = "70579fd6-a9aa-4ab8-b646-43dc0cd28b65";
    const unavailable = "80cf2650-a503-4fbc-8774-e8e4649d5d75";
    const workspace = "041cd974-ab81-4e8e-bc05-c4b3c6742692";
    const origin = process.env.BUILD_DIR ? "https://work-manager.test" : process.env.BASE_URL || "http://127.0.0.1:3000";
    if (process.env.BUILD_DIR) {
      const dist = path.resolve(process.env.BUILD_DIR);
      await page.route("**/*", async (route) => {
        const req = route.request();
        const asset = new URL(req.url());
        if (asset.origin !== origin) return route.abort();
        if (asset.pathname.startsWith("/_next/static/")) {
          return route.fulfill({ path: path.join(dist, asset.pathname.slice("/_next/".length)) });
        }
        if (!["/admin", "/dashboard", "/workspaces"].includes(asset.pathname)) return route.fulfill({ status: 404 });
        const flight = req.headers().rsc === "1" || asset.searchParams.has("_rsc");
        return route.fulfill({
          path: path.join(dist, "server", "app", asset.pathname.slice(1) + (flight ? ".rsc" : ".html")),
          contentType: flight ? "text/x-component" : "text/html; charset=utf-8",
        });
      });
    }
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const key = new URL(req.url()).pathname;
      calls.push(req.method() + " " + key);
      const respond = (json, status = 200) => route.fulfill({ status, json });
      switch (key) {
        case "/api/me": return accountOffline ? respond({ detail: "internal error" }, 503)
          : respond({ id: "actor", role, login_id: "mock", display_name: "테스트 사용자" });
        case "/api/features": return respond(features);
        case "/api/workspaces": return respond([]);
        case "/api/shares/received": return sharesUnavailable ? respond({ detail: "일시 중지" }, 503) : respond([]);
        case "/api/admin/audit": {
          const cursor = new URL(route.request().url()).searchParams.get("cursor");
          if (cursor === "log+/=") return respond({ items: [
            { id: "older", action: "login.success", actor_name: "이전 이벤트", created_at: "2026-12-16T01:00:00Z" }
          ], next_cursor: null });
          return respond({ items: [
          { id: "log", action: "login.success", actor_name: "감사 테스트", created_at: "2026-12-17T01:00:00Z" }
        ], next_cursor: "log+/=" });
        }
        case "/api/me/notifications": return respond({ items: [
          { id: "notice", type: "share_received", title: "받은 공유 안내", read: false, created_at: "2026-12-17T01:00:00Z", link: "/dashboard?tab=collab" },
          { id: "bad", type: "share_received", title: "잘못된 주소", read: true, created_at: "2026-12-17T00:00:00Z", link: "javascript:alert(1)" }
        ], next_cursor: null });
        case "/api/me/notifications/notice/read": return route.fulfill({ status: 204 });
        case "/api/workspaces/locate/issue/" + movedIssue: return respond({ workspace_id: workspace });
        case "/api/goals/" + unmovedGoal: return respond({ title: "이전하지 않은 목표", description: "기존 기록의 본문" });
        case "/api/admin/llm/models":
          return modelFailure ? respond({ detail: "모델 목록 조회 실패" }, 502)
            : respond({ models: ["sample-model"], default_model: "sample-model" });
        case "/api/admin/settings":
          if (req.method() === "PUT") {
            if (promptFailure) return respond({ detail: "저장 실패" }, 503);
            savedPrompt = req.postDataJSON().report_prompt;
          }
          return respond({
          report_prompt: savedPrompt || "기본 보고서 작성 지침",
          report_prompt_is_default: !savedPrompt,
          report_options: { provider: "ollama", allow_report_data: false, ai_ready: false,
            schedule_mode: "off", weekly_hour: 18, monthly_hour: 21, template: "brief" },
        });
        case "/api/admin/scm/settings":
          if (req.method() === "PUT") {
            const body = req.postDataJSON();
            provider = body.scm_type;
            url = body.scm_base_url;
          }
          return respond({ scm_type: provider, scm_base_url: url, supported: ["gitlab","github"] });
        case "/api/admin/scm/webhook": return respond({ configured: false, secret: null, url: null });
        case "/api/me/notifications/unread_count": return respond({ count: 0 });
        default: return respond({ detail: "Unexpected API" }, 404);
      }
    });
    const address = origin + "/admin?tab=settings";
    await page.goto(address);
    const git = page.getByRole("tab", {name:"Git 연동"});
    const reports = page.getByRole("tab", {name:"보고서"});
    await page.getByLabel("GitLab 주소", { exact: true }).fill("https://draft.example.org");
    await reports.click();
    await page.getByText(/모델 목록.*실패|모델 목록을 불러오지 못/).first().waitFor();
    const reportPolicy = page.getByRole("region", { name: "보고서 작성 방식", exact: true });
    await reportPolicy.getByText("Ollama", { exact: true }).waitFor();
    await reportPolicy.getByText("차단", { exact: true }).waitFor();
    await reportPolicy.getByText("자동 생성: 꺼짐", { exact: true }).waitFor();
    const navigation = page.getByRole("navigation", { name: "업무 및 관리" });
    assert.equal(await navigation.getByRole("link", { name: "업무 홈", exact: true }).getAttribute("href"), "/workspaces");
    assert.equal(await navigation.getByRole("link", { name: "기존 업무", exact: true }).count(), 0);
    assert.equal(await navigation.getByRole("link", { name: "설치 관리", exact: true }).getAttribute("aria-current"), "location");
    assert.equal(await page.getByRole("button", { name: "협업관리", exact: true }).count(), 0);
    const toggle = name => page.getByRole("button",{name,exact:true});
    await toggle("다크 모드로 전환").click();
    for (const width of [360,1920]) {
      await page.setViewportSize({width,height:900});
      await toggle("라이트 모드로 전환").waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path:path.join(process.env.SCREENSHOT_DIR,"dark-admin-" + width + ".png"), animations:"disabled",
      });
    }
    await toggle("라이트 모드로 전환").click();
    await page.setViewportSize({width:1440,height:960});
    console.log("Settings requests with LLM unavailable:", [...new Set(calls)]);
    assert.ok(calls.includes("GET /api/admin/scm/settings"), "LLM failure blocked Git settings");
    assert.ok(calls.includes("GET /api/admin/scm/webhook"));
    await git.click();
    const input = page.getByLabel("GitLab 주소", { exact: true });
    await input.waitFor();
    assert.equal(await input.inputValue(), "https://draft.example.org");
    await page.getByRole("button", { name: "웹훅 설정", exact: true }).click();
    const webhook = page.getByRole("dialog", { name: "GitLab 웹훅 설정" });
    await webhook.getByLabel("수신 URL").fill("invalid");
    assert.ok(await webhook.getByRole("button", {name:"시크릿 생성 및 저장"}).isDisabled());
    await page.keyboard.press("Escape");
    await webhook.waitFor({state:"hidden"});
    await page.getByRole("button", { name: "웹훅 설정", exact: true }).and(page.locator(":focus")).waitFor();
    assert.ok(!calls.includes("POST /api/admin/scm/webhook"));
    await input.fill("https://new.example.org");
    await input.press("Tab");
    const save = page.getByRole("button", { name: "GitLab 주소 저장" });
    const style = await save.evaluate(el => {
      const css = getComputedStyle(el);
      const theme = document.createElement("span");
      theme.style.backgroundColor = "var(--primary)";
      theme.style.color = "var(--primary-foreground)";
      el.appendChild(theme);
      const themed = getComputedStyle(theme);
      const result = {
        themed: css.backgroundColor === themed.backgroundColor && css.color === themed.color,
        focused: el === document.activeElement && el.matches(":focus-visible"),
        ring: css.boxShadow !== "none" || (css.outlineStyle !== "none" && css.outlineWidth !== "0px"),
        height: parseFloat(css.height),
        radius: parseFloat(css.borderTopLeftRadius),
      };
      theme.remove();
      return result;
    });
    assert.equal(await save.getAttribute("data-slot"), "button");
    assert.ok(style.themed, "primary action must use the product theme");
    assert.ok(style.focused && style.ring, "tab focus must have a visible ring");
    assert.ok(style.height >= 38 && style.radius >= 10, "primary action uses the product button geometry");
    await save.click();
    await page.getByText("GitLab 주소를 저장했어요.").waitFor();
    assert.equal(url, "https://new.example.org");
    await reports.click();
    modelFailure = false;
    await page.getByRole("button", { name: "다시 시도" }).click();
    const models = page.getByRole("combobox", { name: "보고서 모델", exact: true });
    await models.press("Space");
    await selectOption(models, "sample-model").and(page.getByRole("option", { name: "sample-model", exact: true })).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("listbox").waitFor({ state: "hidden" });
    await models.and(page.locator(":focus")).waitFor();
    const promptButton = page.getByRole("button", {name:"작성 지침 편집"});
    await promptButton.click();
    const editor = page.getByRole("dialog", {name:"작성 지침 편집"});
    await editor.getByRole("textbox").fill("폐기할 초안");
    await page.keyboard.press("Escape");
    await promptButton.and(page.locator(":focus")).waitFor();
    await promptButton.click();
    assert.equal(await editor.getByRole("textbox").inputValue(), "기본 보고서 작성 지침");
    const prompt = editor.getByRole("textbox");
    const savePrompt = editor.getByRole("button", { name: "지침 저장" });
    await prompt.fill("업무별로 간단히 정리해 주세요.");
    promptFailure = true;
    await savePrompt.click();
    await editor.getByRole("alert").waitFor();
    assert.equal(await prompt.inputValue(), "업무별로 간단히 정리해 주세요.");
    promptFailure = false;
    await savePrompt.click();
    await editor.getByText("다음 보고서부터 이 지침을 적용해요.").waitFor();
    assert.equal(savedPrompt, "업무별로 간단히 정리해 주세요.");
    await editor.getByRole("button", {name:"기본값 복원"}).click();
    await respondToConfirmation(page, /작성 지침을 기본값으로 되돌릴까요/);
    await editor.getByRole("button", {name:"기본값 복원", disabled:true}).waitFor();
    await page.waitForFunction(() => document.querySelector("#report-prompt")?.value === "기본 보고서 작성 지침");
    assert.equal(await prompt.inputValue(), "기본 보고서 작성 지침");
    await editor.getByRole("button", { name: "닫기", exact: true }).click();
    await editor.waitFor({state:"hidden"});
    for (const width of [1440, 768, 360]) {
      await page.setViewportSize({ width, height: 920 });
      await reports.click();
      await reportPolicy.waitFor();
      assert.equal(await git.getAttribute("aria-selected"), "false");
      assert.ok(!(await input.isVisible()));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "reports overflow at " + width);
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.SCREENSHOT_DIR, "report-settings-" + width + ".png"), animations: "disabled", fullPage: true,
      });
      await git.click();
      await input.waitFor();
      assert.ok(!(await reportPolicy.isVisible()));
      assert.equal(await input.inputValue(), url);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow at " + width);
      if (process.env.SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, "settings-" + width + ".png"), animations: "disabled", fullPage: true });
      }
    }
    const selectProvider = page.getByLabel("Git 공급자", { exact: true });
    await chooseOption(selectProvider, "github");
    const beforeCancel = calls.length;
    await page.getByRole("button", { name: "GitHub 설정 저장", exact: true }).click();
    const pendingConfirmation = page.getByRole("alertdialog");
    await pendingConfirmation.waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("wm_auth_changed")));
    await pendingConfirmation.waitFor({ state: "hidden" });
    assert.ok(!calls.slice(beforeCancel).includes("PUT /api/admin/scm/settings"));
    await page.reload();
    await chooseOption(selectProvider, "github");
    const saveGitHub = page.waitForResponse(res =>
      new URL(res.url()).pathname === "/api/admin/scm/settings" && res.request().method() === "PUT");
    await page.getByRole("button", { name: "GitHub 설정 저장", exact: true }).click();
    await respondToConfirmation(page, /Git 공급자를 바꿀까요/);
    assert.equal((await saveGitHub).status(), 200);
    assert.equal(provider, "github");
    assert.equal(url, "https://github.com");
    const githubLoad = calls.length;
    await page.reload();
    await selectProvider.waitFor();
    assert.equal(await selectedValue(selectProvider), "github");
    assert.ok(!calls.slice(githubLoad).includes("GET /api/admin/scm/webhook"));
    assert.equal(await page.getByRole("heading", { name: "GitLab 웹훅", exact: true }).count(), 0);
    features = { scm: off, llm: off, mcp: off, public_api_url: null };
    calls.length = 0;
    await page.reload();
    await page.getByText("사용 가능한 연동이 없어요.").waitFor();
    await reportPolicy.getByText("기본 보고서는 AI 연결 없이 사용할 수 있어요.", { exact: true }).waitFor();
    assert.equal(calls.some((call) => /\/(scm|llm|pms|mcp)\//i.test(call)), false);
    assert.doesNotMatch(await page.locator("body").innerText(), /PMS|Plane|Git 보드|형상관리/);
    await page.goto(origin + "/admin?tab=collab");
    await page.waitForURL(origin + "/dashboard?tab=collab");
    await page.goto(origin + "/dashboard");
    await page.waitForURL(origin + "/workspaces");
    const movedHref = "/workspaces?space=" + workspace + "&kind=issue&id=" + movedIssue;
    let start = calls.length;
    await page.goto(origin + "/dashboard?tab=issues&id=" + movedIssue);
    await page.waitForURL(origin + movedHref);
    const movedCalls = calls.slice(start);
    assert.ok(movedCalls.includes("GET /api/workspaces/locate/issue/" + movedIssue));
    assert.ok(!movedCalls.some((call) => call.startsWith("GET /api/issues")));
    await page.goto(origin + "/admin?tab=issues&item_id=" + movedIssue);
    await page.waitForURL(origin + movedHref);
    const detail = page.getByRole("region", { name: "기존 기록 링크" });
    await page.goto(origin + "/dashboard?tab=goals&id=" + unmovedGoal);
    await detail.getByRole("heading", { name: "이전하지 않은 목표" }).waitFor();
    await detail.getByText("기존 기록의 본문", { exact: true }).waitFor();
    assert.equal(await detail.getByRole("link", { name: "계정 기록 목록 보기" }).getAttribute("href"), "/dashboard?tab=goals");
    await page.goto(origin + "/dashboard?tab=summaries&item_id=" + unavailable);
    await detail.getByRole("status").getByText(/열 수 없어요/).waitFor();
    const shareFailure = page.getByRole("alert").filter({ hasText: "공유 목록을 불러오지 못했어요." });
    await shareFailure.waitFor();
    sharesUnavailable = false;
    await shareFailure.getByRole("button", { name: "다시 시도" }).click();
    await shareFailure.waitFor({ state: "detached" });
    assert.equal(await detail.getByRole("heading").count(), 0);
    start = calls.length;
    await page.goto(origin + "/dashboard?tab=goals&id=invalid&item_id=" + unmovedGoal);
    await detail.getByRole("status").getByText(/열 수 없어요/).waitFor();
    assert.ok(!calls.slice(start).some((call) =>
      call.includes("/locate/") || call.includes(unmovedGoal) || call.includes("invalid")));
    await page.goto(origin + "/admin?tab=audit");
    const events = page.getByRole("list", { name: "설치 감사 이벤트" });
    await events.getByText("감사 테스트").waitFor();
    const moreEvents = page.getByRole("button", { name: "더 보기", exact: true });
    await moreEvents.click();
    await events.getByText("이전 이벤트").waitFor();
    assert.equal(await events.getByRole("listitem").count(), 2);
    await moreEvents.waitFor({ state: "detached" });
    await page.goto(origin + "/dashboard?tab=notifications");
    const notices = page.getByRole("list", { name: "계정 알림 목록" });
    await notices.getByText("잘못된 주소").waitFor();
    assert.equal(await notices.getByRole("link").count(), 1);
    assert.equal(await notices.getByRole("link").getAttribute("href"), "/dashboard?tab=collab");
    const markRead = notices.getByRole("button", { name: "받은 공유 안내 읽음 처리" });
    await markRead.click();
    await markRead.waitFor({ state: "detached" });
    accountOffline = true;
    await page.goto(origin + "/dashboard?tab=notifications&space=" + workspace);
    await page.getByRole("alert").getByText(/계정 정보를 확인하지 못했어요/).waitFor();
    assert.equal(await notices.count(), 0);
    accountOffline = false;
    await page.getByRole("button", { name: "계정 다시 확인" }).click();
    await page.setViewportSize({width:1440,height:900});
    const back = page.getByRole("link", { name: "업무 홈", exact: true });
    await back.waitFor();
    assert.equal(await back.getAttribute("href"), "/workspaces?space=" + workspace);
    await notices.getByText("잘못된 주소").waitFor();
    assert.equal(await notices.getByRole("link").getAttribute("href"), "/dashboard?tab=collab&space=" + workspace);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + await notices.getByRole("link").getAttribute("href"));
    await page.getByRole("navigation", {name:"보관함 메뉴"}).getByRole("link", { name: "목표", exact: true }).click();
    await page.waitForURL(origin + "/dashboard?tab=goals&space=" + workspace);
    await back.click();
    await page.waitForURL(origin + "/workspaces?space=" + workspace);
    await page.getByRole("button", { name: "공간 다시 확인" }).waitFor();
    await page.goto(origin + "/dashboard?tab=notifications&space=https://other.invalid");
    await back.waitFor();
    assert.equal(await back.getAttribute("href"), "/workspaces");
    role = "user";
    calls.length = 0;
    await page.goto(address);
    await page.waitForURL(origin + "/workspaces");
    assert.ok(!calls.some((request) => request.includes("/api/admin/")), "non-admin route loaded installation data");
    assert.deepEqual(errors, []);
    console.log("Settings integration checks passed");
  } finally {
    await browser.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
