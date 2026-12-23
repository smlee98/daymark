// Run after next build. Routes serve the prerendered output and fake API responses
// inside Playwright; neither a Next.js server nor a backend server is needed.
// Optional: BUILD_DIR, CHROMIUM_PATH, SCREENSHOT_DIR. Playwright must be resolvable.
const assert = require("node:assert/strict");
const { chooseOption } = require("./radix-select.cjs");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = "https://work-manager.test";
const dist = path.resolve(process.env.BUILD_DIR ?? path.join(__dirname, "..", ".next"));
const password = "Example-Password-012";
const newPassword = "Example-Password-345";

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    const requests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat|Minified React/i.test(message.text())) errors.push(message.text());
    });

    const options = { registration: "open", legacy_login: true, setup_required: false, setup_available: false, providers: [] };
    const profile = { id: "mock-user", role: "user", status: "active", name: "테스트", display_name: "테스트", login_id: null, email: null };
    let rejectLogin = false;
    let rejectPasswordChange = false;
    let mcpEnabled = false;
    let mcpOptedIn = false;
    let linked = [];
    let flow;
    let callbackFailure;
    const session = { access_token: "test-only-session", role: "user", display_name: "테스트" };

    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === "https://accounts.google.com" && url.pathname === "/o/oauth2/v2/auth" && flow) {
        // A network redirect bypasses Playwright's route handler on the next hop.
        return route.fulfill({ contentType: "text/html", body:
          '<script>location.replace("' + origin + '/auth/callback/google?code=fake-code&state=fake-state")</script>' });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/")) {
        const record = { path: url.pathname, method: request.method(), body: request.postDataJSON(), authorization: request.headers().authorization };
        requests.push(record);
        const reply = (json, status = 200) => route.fulfill({ json, status });
        switch (url.pathname) {
          case "/api/auth/options": return reply(options);
          case "/api/auth/setup":
            Object.assign(options, { setup_required: false, setup_available: false, registration: record.body.registration });
            return reply({ ok: true }, 201);
          case "/api/auth/social/links": return reply({ linked });
          case "/api/auth/social/google/start":
            flow = record.body.action;
            return reply({ url: "https://accounts.google.com/o/oauth2/v2/auth?state=fake-state" });
          case "/api/auth/social/google/complete":
            if (callbackFailure) return reply({detail: {code:callbackFailure.code}}, callbackFailure.status);
            if (flow === "link") {
              if (!record.authorization) return reply({ detail: "로그인이 필요해요." }, 401);
              linked = ["google"];
              return reply({ action: "link" });
            }
            return flow === "login" ? reply({ action: "login", ...session }) : reply({}, 400);
          case "/api/auth/social/google":
            if (record.method !== "DELETE" || !record.authorization) return reply({}, 401);
            linked = [];
            return reply({ ok: true });
          case "/api/auth/login": return rejectLogin ? reply({ detail: "아이디 또는 비밀번호를 확인해 주세요." }, 401) : reply(session);
          case "/api/auth/signup": return reply(session);
          case "/api/auth/recover-token": return reply({ token: "ABCD2345", display_name: "테스트" });
          case "/api/auth/reset-password": return reply({ ok: true });
          case "/api/auth/upgrade":
            profile.login_id = record.body.login_id;
            return reply(session);
          case "/api/auth/change-password": return rejectPasswordChange ? reply({ detail: "현재 비밀번호를 확인해 주세요." }, 422) : reply(session);
          case "/api/me/mcp-preference":
            assert.equal(record.method, "PUT");
            mcpOptedIn = record.body.enabled;
            return reply({ enabled: mcpOptedIn });
          case "/api/auth/rotate-token": return reply({ token: "NEW23456" });
          case "/api/admin/users":
            return reply([profile, { id: "other", role: "user", status: "active", display_name: "동료", login_id: "other" }]);
          case "/api/admin/account-codes":
            return reply({ code: "visible-once", expires_at: "2030-01-01T00:00:00Z" });
          case "/api/auth/verify-email":
            profile.email = "verified@example.test";
            return reply({ ok: true });
          case "/api/me": return reply(profile);
          case "/api/features":
            return reply({
              scm: { enabled: false },
              mcp: { enabled: mcpEnabled, opted_in: mcpOptedIn, usable: mcpEnabled && mcpOptedIn },
              llm: { enabled: false },
              public_api_url: null,
            });
          case "/api/me/work":
            return reply({ summaries: [], goals: [], issues: [] });
          case "/api/workspaces":
            return reply([{ id: "personal", kind: "personal", role: "owner", name: "개인 공간" }]);
          case "/api/workspaces/personal/records":
          case "/api/workspaces/personal/tasks":
          case "/api/workspaces/personal/projects":
            return reply([]);
          case "/api/me/notifications/unread_count":
            return reply({ count: 0 });
          default: return reply({}, 404);
        }
      }

      // Only serve files from the selected build; no network access or credentials.
      if (url.pathname.startsWith("/_next/static/")) {
        const file = url.pathname.replace(/^\/_next\//, "").replace(/%5B/gi, "[").replace(/%5D/gi, "]");
        return route.fulfill({ path: path.join(dist, file) });
      }
      if (url.pathname === "/favicon.ico") return route.fulfill({ status: 204 });
      const routes = new Set(["/login", "/register", "/recover", "/account", "/dashboard", "/admin", "/setup", "/workspaces", "/auth/callback/google"]);
      if (!routes.has(url.pathname)) return route.fulfill({ status: 404, body: "Not found" });
      const isFlight = request.headers().rsc === "1" || url.searchParams.has("_rsc");
      return route.fulfill({
        path: path.join(dist, "server", "app", url.pathname.slice(1) + (isFlight ? ".rsc" : ".html")),
        contentType: isFlight ? "text/x-component" : "text/html; charset=utf-8",
      });
    });

    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = (name) => page.getByLabel(name, { exact: true });
    const payload = (endpoint) => requests.filter((entry) => entry.path === "/api/auth/" + endpoint).at(-1)?.body;
    options.setup_required = true;
    options.setup_available = true;
    options.registration = "closed";
    await page.goto(origin + "/login");
    await page.getByRole("link", { name: "최초 설정으로 이동" }).click();
    await field("설치 확인 키").fill("temporary-test-install-secret-only");
    await field("관리자 이름").fill("   ");
    await field("관리자 아이디").fill("setup-admin");
    await field("관리자 비밀번호").fill(password);
    await chooseOption(field("가입 방식"), "invite", { keyboard: true });
    await button("설정 완료").click();
    await page.getByRole("alert").filter({ hasText: "관리자 이름을 입력해 주세요." }).waitFor();
    assert.equal(await field("관리자 이름").getAttribute("aria-invalid"), "true");
    await field("관리자 이름").fill("설치 관리자");
    await button("설정 완료").click();
    await page.getByRole("heading", { name: "초기 설정을 마쳤어요" }).waitFor();
    assert.deepEqual(payload("setup"), {
      setup_token: "temporary-test-install-secret-only", name: "설치 관리자",
      login_id: "setup-admin", password, registration: "invite",
    });
    await page.goto(origin + "/setup");
    await page.getByRole("heading", { name: "이미 설정된 설치 환경이에요" }).waitFor();
    assert.equal(await field("설치 확인 키").count(), 0);

    options.registration = "open";
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(origin + "/login");
    await button("기존 PIN으로 로그인").waitFor();
    assert.match(await page.title(), /^Daymark/);
    const brand = page.getByText("Daymark", { exact: true });
    await brand.waitFor();
    assert.equal(await brand.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.match(await page.locator('link[rel="icon"][type="image/svg+xml"]').getAttribute("href"), /^\/icon\.svg/);
    await button("다크 모드로 전환").click();
    await button("라이트 모드로 전환").waitFor();
    for (const width of [360, 1920]) {
      await page.setViewportSize({width, height:900});
      await assertLoginPlacement();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path:path.join(process.env.SCREENSHOT_DIR, "dark-login-" + width + ".png"), animations:"disabled",
      });
    }
    await button("라이트 모드로 전환").click();
    await field("아이디 또는 이메일").fill("   ");
    await field("비밀번호").fill(password);
    await button("로그인").click();
    await page.getByRole("alert").filter({ hasText: "로그인에 사용할 아이디를 입력해 주세요." }).waitFor();
    assert.equal(await field("아이디 또는 이메일").getAttribute("aria-invalid"), "true");
    rejectLogin = true;
    await field("아이디 또는 이메일").fill("example-user");
    await field("비밀번호").fill(password);
    await field("아이디 또는 이메일").focus();
    await page.keyboard.press("Tab");
    assert.equal(await field("비밀번호").evaluate((el) => el === document.activeElement), true);
    const focusRing = await field("비밀번호").evaluate((el) => window.getComputedStyle(el.closest('[data-slot="input-group"]')).boxShadow);
    assert.notEqual(focusRing, "none");
    await page.keyboard.press("Tab");
    assert.equal(await button("비밀번호 표시").evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press("Space");
    assert.equal(await field("비밀번호").getAttribute("type"), "text");
    assert.equal(await button("비밀번호 표시").getAttribute("aria-pressed"), "true");
    await button("비밀번호 표시").click();
    await button("로그인").click();
    await page.getByRole("alert").getByText("아이디 또는 비밀번호를 확인해 주세요.").waitFor();
    assert.deepEqual(payload("login"), { identifier: "example-user", password });
    assert.equal(await field("아이디 또는 이메일").inputValue(), "example-user");

    async function assertLoginPlacement() {
      const bounds = await page.getByRole("main").locator(":scope > div").boundingBox();
      const { height } = page.viewportSize();
      assert.ok(bounds.y >= 0, "the login start must be reachable");
      if (bounds.height <= height) assert.ok(Math.abs(bounds.y * 2 + bounds.height - height) <= 2, "login must be vertically centered");
    }
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await assertLoginPlacement();
      // Measure the settled default state, not the hover transition after submitting.
      await page.mouse.move(0, 0);
      const dimensions = await button("로그인").evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished));
        const style = getComputedStyle(el);
        return [style.height, style.borderRadius, style.fontSize, style.fontWeight, style.backgroundColor];
      });
      assert.deepEqual(dimensions, ["56px", "16px", "17px", "600", "rgb(49, 130, 246)"]);
      const fit = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      assert.ok(fit, `Login overflows at ${width}px`);
      if (process.env.SCREENSHOT_DIR) {
        await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `account-login-${width}.png`), fullPage: true });
      }
    }

    rejectLogin = false;
    await button("기존 PIN으로 로그인").click();
    await field("이름 또는 8자리 토큰").fill("테스트");
    await field("PIN").fill("012345");
    await button("로그인").click();
    await page.waitForURL(origin + "/workspaces");
    await page.getByRole("button", { name: "공간 전환: 개인 공간", exact: true }).waitFor();
    assert.deepEqual(payload("login"), { identifier: "테스트", pin: "012345" });

    options.registration = "invite";
    await page.goto(origin + "/register");
    await field("이름").fill("테스트");
    await field("아이디").fill("example-user");
    await field("초대 코드").fill("invite-code");
    await field("비밀번호").fill("short");
    await button("계정 만들기").click();
    await page.getByRole("alert").getByText(/12~128자/).waitFor();
    assert.equal(payload("signup"), undefined);
    await field("비밀번호").fill(password);
    await button("계정 만들기").click();
    await page.waitForURL(origin + "/workspaces");
    assert.deepEqual(payload("signup"), { name: "테스트", login_id: "example-user", password, invite_code: "invite-code" });

    options.registration = "closed";
    await page.goto(origin + "/register");
    await page.getByRole("status").getByText(/가입할 수 없어요/).waitFor();
    assert.equal(await button("계정 만들기").count(), 0);

    await page.goto(origin + "/recover");
    await field("재설정 코드").fill("reset-code");
    await field("새 비밀번호").fill(newPassword);
    await button("비밀번호 변경").click();
    await page.getByRole("heading", { name: "비밀번호를 바꿨어요", exact: true }).waitFor();
    assert.deepEqual(payload("reset-password"), { code: "reset-code", new_password: newPassword });

    await page.goto(origin + "/recover?mode=pin");
    await field("이름").fill("   ");
    await field("PIN").fill("012345");
    await field("PIN").press("Enter");
    await page.getByRole("alert").filter({ hasText: "기존 계정의 이름을 입력해 주세요." }).waitFor();
    assert.equal(await field("이름").getAttribute("aria-invalid"), "true");
    assert.ok(await field("이름").evaluate(el => el === document.activeElement));
    await field("이름").fill("테스트");
    await field("PIN").fill("012345");
    await chooseOption(field("토큰 복구 방식"), "rotate");
    await button("새 토큰 발급").click();
    await field("8자리 토큰").waitFor();
    assert.equal(await field("8자리 토큰").inputValue(), "ABCD2345");
    assert.deepEqual(payload("recover-token"), { name: "테스트", pin: "012345", action: "rotate" });

    await page.goto(origin + "/account");
    const upgrade = button("아이디와 비밀번호 설정");
    const accountDialog = name => page.getByRole("dialog", { name, exact: true });
    await upgrade.focus();
    const beforeAccount = await page.evaluate(() => [location.href, scrollY, document.documentElement.scrollHeight]);
    assert.equal(await field("새 아이디").count(), 0);
    await upgrade.click();
    const upgradeDialog = accountDialog("아이디와 비밀번호 설정");
    await upgradeDialog.getByLabel("새 아이디").and(page.locator(":focus")).waitFor();
    assert.deepEqual(await page.evaluate(() => [location.href, scrollY, document.documentElement.scrollHeight]), beforeAccount);
    await field("새 아이디").fill("discard-this");
    await page.keyboard.press("Escape");
    await upgrade.and(page.locator(":focus")).waitFor();
    await upgrade.click();
    assert.equal(await field("새 아이디").inputValue(), "");
    await field("새 아이디").fill("example-user");
    await field("현재 PIN").fill("012345");
    await field("새 비밀번호").fill(newPassword);
    await button("로그인 방식 전환").click();
    await page.getByRole("status").getByText(/아이디와 비밀번호로 로그인/).waitFor();
    assert.deepEqual(payload("upgrade"), { login_id: "example-user", old_pin: "012345", new_password: newPassword });
    await button("비밀번호 변경").and(page.locator(":focus")).waitFor();
    await button("비밀번호 변경").click();
    const passwordDialog = accountDialog("비밀번호 변경");
    await passwordDialog.waitFor();
    await field("현재 비밀번호").fill(newPassword);
    await field("새 비밀번호").fill(password);
    rejectPasswordChange = true;
    await passwordDialog.getByRole("button", { name: "비밀번호 변경", exact: true }).click();
    await passwordDialog.getByRole("alert").getByText("입력한 값의 형식과 길이를 확인해 주세요.").waitFor();
    assert.equal(await field("새 비밀번호").inputValue(), password);
    rejectPasswordChange = false;
    await passwordDialog.getByRole("button", { name: "비밀번호 변경", exact: true }).click();
    await page.getByRole("status").getByText("비밀번호를 바꿨어요.").waitFor();
    assert.deepEqual(payload("change-password"), { old_password: newPassword, new_password: password });
    await button("이메일 확인").click();
    await accountDialog("이메일 확인").waitFor();
    await field("이메일 확인 코드").fill("verification-code");
    await accountDialog("이메일 확인").getByRole("button", { name: "이메일 확인", exact: true }).click();
    await page.getByText("verified@example.test", { exact: true }).waitFor();
    assert.deepEqual(payload("verify-email"), { code: "verification-code" });
    await page.setViewportSize({width:1920,height:900});
    await button("다크 모드로 전환").click();
    await button("라이트 모드로 전환").waitFor();
    assert.deepEqual(await page.locator("main > div").first().evaluate(el => {
      const { left, right } = el.getBoundingClientRect();
      return [left, innerWidth - right];
    }), [32, 32], "account grid uses the full width between the desktop gutters");
    if (process.env.SCREENSHOT_DIR) await page.screenshot({
      path:path.join(process.env.SCREENSHOT_DIR,"dark-account-1920.png"), animations:"disabled",fullPage:true,
    });
    await button("라이트 모드로 전환").click();
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.SCREENSHOT_DIR, "account-overview-" + width + ".png"), animations: "disabled",
      });
      await button("비밀번호 변경").click();
      const securityDialog = accountDialog("비밀번호 변경");
      await securityDialog.getByLabel("현재 비밀번호", { exact: true }).and(page.locator(":focus")).waitFor();
      assert.ok(await securityDialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientWidth <= innerWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.SCREENSHOT_DIR, "account-password-" + width + ".png"), animations: "disabled",
      });
      await page.keyboard.press("Escape");
      await button("비밀번호 변경").and(page.locator(":focus")).waitFor();
    }
    options.providers = ["google"];
    await page.reload();
    await button("Google 연결").click();
    await accountDialog("Google 계정을 연결할까요?").getByLabel("소셜 로그인 변경에 사용할 비밀번호", { exact: true }).and(page.locator(":focus")).waitFor();
    await button("소셜 로그인 변경 취소").click();
    await button("Google 연결").and(page.locator(":focus")).waitFor();
    await button("Google 연결").click();
    await field("소셜 로그인 변경에 사용할 비밀번호").fill(password);
    await button("연결 계속하기").click();
    await button("Google 연결 해제").waitFor();
    assert.deepEqual(payload("social/google/start"), { action: "link", password });
    assert.deepEqual(payload("social/google/complete"), { code: "fake-code", state: "fake-state" });
    assert.equal(requests.filter((r) => r.path === "/api/auth/social/google/complete").length, 1);
    assert.ok(!page.url().includes("fake-code"));

    await page.evaluate(() => localStorage.removeItem("wm_jwt"));
    options.providers = ["google", "github"];
    await page.goto(origin + "/login");
    await button("Google로 로그인").waitFor();
    await page.getByRole("button", { name: /GitHub.*로그인/i }).waitFor();
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await assertLoginPlacement();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "social sign-in overflow " + width);
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.SCREENSHOT_DIR, "social-login-" + width + ".png"), animations: "disabled", fullPage: true,
      });
    }
    await page.setViewportSize({ width: 360, height: 480 });
    await assertLoginPlacement();
    await button("Google로 로그인").scrollIntoViewIfNeeded();
    await page.setViewportSize({ width: 1440, height: 900 });
    await button("Google로 로그인").click();
    await page.waitForURL(origin + "/workspaces");
    assert.deepEqual(payload("social/google/start"), { action: "login" });
    assert.equal(await page.evaluate(() => localStorage.getItem("wm_jwt")), session.access_token);
    assert.equal(requests.filter((r) => r.path === "/api/auth/social/google/complete").length, 2);
    await page.goto(origin + "/auth/callback/google?error=access_denied&state=fake-state");
    await page.getByRole("heading", { name: "Google 인증을 취소했어요" }).waitFor();
    assert.equal(new URL(page.url()).search, "");
    assert.equal(requests.filter((r) => r.path === "/api/auth/social/google/complete").length, 2);

    await page.evaluate(() => localStorage.removeItem("wm_jwt"));
    for (const [status, message] of [[400, "인증 요청이 만료됐어요"], [502, "Google 인증을 확인하지 못했어요"]]) {
      callbackFailure = { status };
      await page.goto(origin + "/auth/callback/google?code=fake-code&state=fake-state");
      await page.getByRole("heading", { name: message, exact: true }).waitFor();
      assert.equal(new URL(page.url()).search, "");
      assert.equal(await page.evaluate(() => localStorage.getItem("wm_jwt")), null);
    }
    callbackFailure = {status:401, code:"social_not_linked"};
    await page.setViewportSize({ width:360, height:720 });
    await page.goto(origin + "/auth/callback/google?code=fake-code&state=fake-state");
    await page.getByRole("heading", { name: "Google 계정을 먼저 연결해 주세요" }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole("link", {name:"아이디와 비밀번호로 로그인", exact:true}).click();
    await field("아이디 또는 이메일").fill("existing-user");
    await field("비밀번호").fill(password);
    await button("로그인").click();
    await page.waitForURL(origin + "/account#social-login");
    await button("Google 연결 해제").waitFor();
    assert.equal(requests.filter(r=>r.path === "/api/auth/social/google/start").length, 2);
    callbackFailure = undefined;
    await page.setViewportSize({ width:1440, height:900 });

    options.providers = [];
    await page.goto(origin + "/account");
    await page.getByText("연결됨 · 현재 로그인에 사용 불가", { exact: true }).waitFor();
    await button("Google 연결 해제").click();
    await field("소셜 로그인 변경에 사용할 비밀번호").fill(password);
    await button("연결 해제 확인").click();
    await page.getByText("Google 연결을 해제했어요.", { exact: true }).waitFor();
    assert.deepEqual(payload("social/google"), { password });
    assert.equal(await button("Google 연결").count(), 0);

    assert.equal(await button("MCP 토큰 재발급").count(), 0);
    mcpEnabled = true;
    await page.reload();
    const preference = page.getByRole("checkbox", { name: "MCP 사용" });
    await preference.waitFor();
    assert.equal(await preference.isChecked(), false);
    assert.equal(await button("MCP 토큰 재발급").count(), 0);
    await preference.click();
    await page.getByRole("checkbox", {name:"MCP 사용",checked:true}).waitFor();
    await button("MCP 토큰 재발급").click();
    await button("취소").click();
    assert.ok(!requests.some((r) => r.path === "/api/auth/rotate-token"));
    await button("MCP 토큰 재발급").click();
    await accountDialog("MCP 토큰 재발급").getByRole("button", { name: "기존 토큰 폐기 후 발급" }).click();
    await page.getByText("NEW23456", { exact: true }).waitFor();
    await button("토큰 숨기기").click();
    assert.equal(await page.getByText("NEW23456", { exact: true }).count(), 0);
    await preference.click();
    await page.getByRole("checkbox", {name:"MCP 사용",checked:false}).waitFor();
    await button("MCP 토큰 재발급").waitFor({ state: "hidden" });
    await page.getByRole("link", { name: "업무 화면으로 돌아가기", exact: true }).click();
    await page.waitForURL(origin + "/workspaces");

    for (const adminRole of ["admin", "root"]) {
      profile.role = session.role = adminRole;
      await page.evaluate(() => localStorage.removeItem("wm_jwt"));
      const start = requests.length;
      await page.goto(origin + "/login");
      await field("아이디 또는 이메일").fill("setup-admin");
      await field("비밀번호").fill(password);
      await button("로그인").click();
      await page.waitForURL(origin + "/workspaces");
      await page.getByRole("button", { name: "공간 전환: 개인 공간", exact: true }).waitFor();
      const landing = requests.slice(start);
      assert.equal(await page.getByRole("link", { name: "설치 관리", exact: true }).getAttribute("href"), "/admin");
      assert.ok(landing.some((r) => r.path === "/api/workspaces"));
      assert.ok(!landing.some((r) => r.path.startsWith("/api/admin/") || r.path === "/api/me/work"),
        "Installation administrators should not fetch global or legacy data on login");
    }
    profile.role = "root";
    options.registration = "invite";
    await page.goto(origin + "/admin");
    await page.getByRole("heading", { name: "사용자 관리", exact: true }).first().waitFor();
    await button("계정 코드 발급").click();
    await chooseOption(field("코드 용도"), "reset");
    await chooseOption(field("받을 계정"), "other");
    assert.ok(await button("코드 발급").isDisabled());
    await page.getByRole("checkbox").check();
    await button("코드 발급").click();
    await field("일회용 코드").waitFor();
    assert.equal(await field("일회용 코드").inputValue(), "visible-once");
    assert.deepEqual(requests.find((r) => r.path === "/api/admin/account-codes").body, { kind: "reset", user_id: "other" });
    await button("코드 숨기기").click();
    await button("계정 코드 발급").click();
    await chooseOption(field("코드 용도"), "invite");
    assert.equal(await field("받을 계정").count(), 0);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Admin overflow at " + width);
    }

    assert.deepEqual(errors, []);
    console.log("Offline account flows passed (setup, password/PIN/social login, link/unlink, signup, recovery, upgrade, email, MCP rotation, admin codes, responsive layout).");
  } finally {
    await browser.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
