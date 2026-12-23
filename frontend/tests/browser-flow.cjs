// Invoked by backend/tests/browser_flow.py. stdout is reserved for ASGI requests.
const assert = require("node:assert/strict");
const { chooseOption } = require("./radix-select.cjs");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { chromium } = require("playwright");

const dist = path.resolve(process.env.BUILD_DIR || path.join(__dirname, "../.next"));
const origin = "https://flow.test";
const pending = new Map();
const replies = createInterface({ input: process.stdin });
replies.on("line", line => {
  const { id, ...result } = JSON.parse(line);
  pending.get(id)(result);
  pending.delete(id);
});

async function routeRequest(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname.startsWith("/api/")) {
    const id = randomUUID();
    const headers = { "content-type": "application/json" };
    if (request.headers().authorization) headers.authorization = request.headers().authorization;
    const response = new Promise(resolve => pending.set(id, resolve));
    process.stdout.write(JSON.stringify({ id, path: url.pathname + url.search, method: request.method(),
      headers, body: request.postData() || "" }) + "\n");
    return route.fulfill({ ...await response, contentType: "application/json" });
  }
  if (url.pathname.startsWith("/_next/static/")) {
    return route.fulfill({ path: path.join(dist, url.pathname.slice(7)) });
  }
  if (!["/workspaces", "/dashboard", "/register", "/login", "/setup"].includes(url.pathname)) return route.fulfill({ status: 404 });
  const flight = request.headers().rsc === "1" || url.searchParams.has("_rsc");
  return route.fulfill({ path: path.join(dist, "server/app", url.pathname.slice(1) + (flight ? ".rsc" : ".html")),
    contentType: flight ? "text/x-component" : "text/html; charset=utf-8" });
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
const password = "Browser-test-" + randomUUID();

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    ctx.setDefaultTimeout(6500);
    await ctx.route("**/*", routeRequest);
    const page = await ctx.newPage();
    await page.goto(origin + "/setup");
    const setupKey = field(page, "설치 확인 키");
    await setupKey.or(heading(page, "이미 설정된 설치 환경이에요")).waitFor();
    if (await setupKey.count()) {
      await field(page, "설치 확인 키").fill(process.env.SETUP_TOKEN);
      await field(page, "관리자 이름").fill("설치 검증");
      await field(page, "관리자 아이디").fill("qa-admin");
      await field(page, "관리자 비밀번호").fill(password);
      await chooseOption(field(page, "가입 방식"), "open", { keyboard: true });
      await button(page, "설정 완료").click();
      await heading(page, "초기 설정을 마쳤어요").waitFor();
    }
    async function signup(tab) {
      const id = "qa-" + randomUUID().slice(0, 12);
      await tab.goto(origin + "/register");
      await field(tab, "이름").fill("검증 " + id);
      await field(tab, "아이디").fill(id);
      await field(tab, "비밀번호").fill(password);
      await button(tab, "계정 만들기").click();
      await button(tab, "기록 작성").waitFor();
      return id;
    }
    const owner = await signup(page);
    const homeUrl = page.url();
    await button(page, "기록 작성").click();
    const composer = page.getByRole("dialog", { name: "기록 작성", exact: true });
    await composer.waitFor();
    assert.equal(page.url(), homeUrl);
    await chooseOption(composer.getByLabel("기록 유형", { exact: true }), "issue");
    await composer.getByLabel("기록 제목", { exact: true }).fill("첫 계정의 비공개 이슈");
    await composer.getByRole("button", { name: "기록 추가", exact: true }).click();
    await composer.waitFor({ state: "hidden" });
    assert.equal(page.url(), homeUrl);
    const issue = page.getByRole("link", { name: "첫 계정의 비공개 이슈", exact: true });
    await issue.waitFor();
    await page.getByRole("link", { name:"프로젝트", exact:true }).click();
    await button(page, "프로젝트 만들기").click();
    await field(page, "프로젝트 이름").fill("검증 프로젝트");
    await button(page, "만들기").click();
    await page.getByRole("link", {name:"검증 프로젝트", exact:true}).click();
    const projectNav = page.getByRole("navigation", {name:"프로젝트 메뉴"});
    await projectNav.getByRole("link", {name:"이슈", exact:true}).click();
    await button(page, "이슈 작성").click();
    const projectIssue = page.getByRole("dialog", {name:"이슈 작성", exact:true});
    await projectIssue.getByLabel("기록 제목").fill("프로젝트 검증 이슈");
    await projectIssue.getByRole("button", {name:"기록 추가"}).click();
    await page.getByRole("link", {name:"프로젝트 검증 이슈", exact:true}).click();
    await button(page, "관련 할 일 만들기").click();
    const linked = page.getByRole("dialog", {name:"할 일 작성", exact:true});
    await linked.getByLabel("할 일 제목").fill("연결 과제");
    await linked.getByRole("button", {name:"할 일 추가"}).click();
    await page.getByRole("link", {name:"할 일: 연결 과제"}).waitFor();
    await page.getByRole("link", {name:"소속 프로젝트 보기"}).click();
    await page.getByRole("heading", {name:"최근 활동", exact:true}).waitFor();
    await page.getByRole("link", {name:/연결 과제/}).waitFor();
    assert.equal(await issue.count(), 0);
    await projectNav.getByRole("link", {name:"할 일", exact:true}).click();
    await page.getByRole("link", {name:"연결 과제", exact:true}).click();
    const taskDetail = page.getByRole("dialog", {name:"할 일 상세"});
    await taskDetail.getByRole("button", {name:"완료 처리"}).click();
    await taskDetail.getByRole("button", {name:"업무일지에 기록"}).click();
    const log = page.getByRole("dialog", {name:"업무일지 작성"});
    assert.equal(await log.getByLabel("기록 제목").inputValue(), "연결 과제");
    await log.getByLabel("기록 제목").fill("과제 처리 내역");
    await log.getByRole("button", {name:"기록 추가"}).click();
    await taskDetail.getByRole("link", {name:/과제 처리 내역/}).waitFor();
    await page.keyboard.press("Escape");
    await taskDetail.waitFor({state:"hidden"});
    await projectNav.getByRole("link", {name:"업무일지", exact:true}).click();
    await page.getByRole("link", {name:"과제 처리 내역", exact:true}).waitFor();
    assert.equal(await page.getByRole("link", { name: "기록 보관함" }).count(), 0);
    await page.getByRole("button", { name: /^공간 전환:/ }).click();
    await button(page, "조직 만들기 및 참여").click();
    await field(page, "새 조직 이름").fill("검증 조직");
    await button(page, "조직 만들기").click();
    await button(page, "공간 전환: 검증 조직").waitFor();
    await page.waitForURL(/workspaces\?space=[a-f0-9-]+$/);
    const org = page.url();
    await issue.waitFor({ state: "hidden" });
    await page.getByRole("link", { name: "캘린더", exact: true }).click();
    assert.equal(await page.getByRole("link", { name: "계정 기록" }).count(), 0);
    await page.goto(origin + "/dashboard?tab=workspace&space=" + new URL(org).searchParams.get("space"));
    await page.waitForURL(origin + "/dashboard?tab=workspace&space=" + new URL(org).searchParams.get("space"));
    await page.getByRole("link", { name: "업무 홈", exact: true }).click();
    await page.waitForURL(org);
    await button(page, "검증 조직").waitFor();
    assert.equal(await button(page, "검증 조직").getAttribute("aria-pressed"), "true");
    await issue.waitFor({ state: "hidden" });
    await page.goto(origin + "/workspaces");
    await issue.waitFor();
    const other = await ctx.newPage();
    const second = await signup(other);
    await issue.waitFor({ state: "hidden" });
    await button(page, "기록 작성").waitFor();
    await page.getByText("검증 " + second, { exact: true }).first().waitFor();
    assert.equal(await button(page, "검증 조직").count(), 0);
    await other.goto(org);
    await button(other, "기록 작성").waitFor();
    assert.equal(await button(other, "검증 조직").count(), 0);
    const denied = await other.evaluate(async space => {
      const headers = { Authorization: "Bearer " + localStorage.getItem("wm_jwt") };
      return Promise.all(["/api/workspaces/" + space + "/records", "/api/admin/users"].map(
        async path => (await fetch(path, { headers })).status
      ));
    }, new URL(org).searchParams.get("space"));
    assert.deepEqual(denied, [404, 403]);
    await button(other, "로그아웃").click();
    await page.waitForURL(origin + "/login");
    await field(page, "아이디 또는 이메일").fill(owner);
    await field(page, "비밀번호").fill(password);
    await button(page, "로그인").click();
    await issue.waitFor();
    await page.setViewportSize({ width: 360, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.error("ASGI browser flow passed: signup, private record, project, task/issue links, completion and linked journal, organization, account switch, logout, login, mobile.");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { replies.close(); process.stdin.unref(); });
