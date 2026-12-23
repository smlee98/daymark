// Run against a local production build with Playwright, without starting servers.
const assert = require("node:assert/strict");
const { respondToConfirmation } = require("./confirm-dialog.cjs");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const dist = path.resolve(process.env.BUILD_DIR || path.join(__dirname, "..", ".next"));
  const origin = "https://tools.test";
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("wm_jwt", "offline");
      Object.defineProperty(navigator,"clipboard",{value:{
        writeText: async text => { window.copied = text; },
      }});
    });
    const off = { enabled:false, configured:false, connected:false, can_manage:false };
    const on = { enabled:true, configured:true, connected:true, can_manage:true };
    const state = { enabled:true, work_guide:"업무 기본", work_is_default:true, git_guide:"Git 기본", git_is_default:true };
    let scm = on;
    let base = "https://tools.example.test/api/";
    let tokens = 0;
    let manage = true;
    let deny = "";
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) return route.fulfill({path:path.join(dist,url.pathname.slice(7))});
      if (["/dashboard","/admin"].includes(url.pathname)) return route.fulfill({
        path:path.join(dist,"server/app",url.pathname.slice(1)+".html"),contentType:"text/html; charset=utf-8"});
      const reply = (json,status=200) => route.fulfill({json,status});
      if (!url.pathname.startsWith("/api/")) return reply({},404);
      const api = url.pathname.slice(4);
      const body = request.postDataJSON();
      if (api === deny) return reply({detail:"sensitive error"},403);
      switch (api) {
        case "/workspaces": return reply([{id:"personal",kind:"personal",name:"나의 공간",role:"owner"}]);
        case "/me": return reply({id:"self",name:"관리자",login_id:"admin",role:"admin"});
        case "/features": return reply({llm:off,scm,mcp:{...on,enabled:state.enabled,opted_in:true,usable:state.enabled,can_manage:manage},public_api_url:base});
        case "/me/notifications/unread_count": return reply({count:0});
        case "/admin/mcp":
          assert.ok(manage);
          return reply(state);
        case "/admin/mcp/enabled":
          assert.equal(request.method(),"POST");
          state.enabled = body.enabled;
          return reply(state);
        case "/admin/mcp/guide":
          assert.equal(request.method(),"PUT");
          state[body.kind+"_guide"] = body.guide;
          state[body.kind+"_is_default"] = false;
          return reply(state);
        case "/admin/mcp/guide/reset":
          assert.equal(request.method(),"POST");
          state[body.kind+"_guide"] = body.kind === "work" ? "업무 기본" : "Git 기본";
          state[body.kind+"_is_default"] = true;
          return reply(state);
        case "/me/token":
          tokens++;
          return reply({token:"ABCD2345"});
        default: errors.push(api); return reply({},404);
      }
    });
    const button = name => page.getByRole("button",{name,exact:true});
    const go = route => page.goto(origin+route);
    const hidden = async () => assert.doesNotMatch(await page.locator("body").textContent(),/ABCD2345|sensitive error/);
    async function responsive(view) {
      for (const width of [360,768,1440]) {
        await page.setViewportSize({width,height:900});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),view + " overflow " + width);
        if (process.env.SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,view+"-"+width+".png"),fullPage:true});
      }
    }
    await go("/admin?tab=mcp");
    const editors = page.locator("textarea");
    const work = button("업무기록 안내문 편집");
    const git = button("Git(형상관리) 안내문 편집");
    const editor = page.getByRole("dialog");
    await git.waitFor();
    assert.equal(await editors.count(),0);
    await responsive("mcp-admin");
    await git.click();
    await editor.getByRole("textbox").and(page.locator(":focus")).waitFor();
    await editor.getByRole("textbox").fill("저장 전 Git 초안");
    await page.keyboard.press("Escape");
    await git.and(page.locator(":focus")).waitFor();
    await work.click();
    await editor.getByRole("textbox").fill("새 업무 안내");
    await button("저장(적용)").click();
    await editor.getByText("안내문을 저장했어요. 다음 연결부터 적용돼요.").waitFor();
    await responsive("mcp-guide-edit");
    await button("닫기").click();
    await editor.waitFor({state:"hidden"});
    await button("사용 중지").click();
    await button("재개").waitFor();
    assert.equal(state.work_guide,"새 업무 안내");
    assert.equal(state.enabled,false);
    await button("재개").click();
    await button("사용 중지").waitFor();
    await work.click();
    await button("기본값 복원").click();
    await respondToConfirmation(page, /이 안내문을 기본값으로 되돌릴까요/);
    await page.waitForFunction(()=>document.querySelector("textarea")?.value==="업무 기본");
    await button("닫기").click();
    await editor.waitFor({state:"hidden"});
    await git.click();
    assert.equal(await editor.getByRole("textbox").inputValue(),"저장 전 Git 초안");
    deny = "/admin/mcp/guide";
    await button("저장(적용)").click();
    await page.getByText("MCP 관리 권한을 확인할 수 없어요.").waitFor();
    assert.equal(await editors.count(),0);
    assert.equal(await editor.count(),0);
    await hidden();
    deny = "";
    await button("다시 시도").click();
    await git.click();
    assert.equal(await editor.getByRole("textbox").inputValue(),"Git 기본");
    const workspace = "041cd974-ab81-4e8e-bc05-c4b3c6742692";
    await go("/dashboard?tab=guide&space=" + workspace);
    await button("등록 명령 보기").waitFor();
    assert.equal(tokens,0);
    await responsive("mcp-guide");
    for (const [name,endpoint] of [["업무관리만","/mcp"],["Git만","/git/mcp"],["둘 다","/all/mcp"]]) {
      await button(name).click();
      await hidden();
      await button("등록 명령 보기").click();
      await button("등록 명령 복사").click();
      const copied = await page.evaluate(()=>window.copied);
      assert.ok(copied.includes("https://tools.example.test/api"+endpoint+'"'));
      assert.ok(copied.endsWith('Bearer ABCD2345"'));
    }
    assert.equal(tokens,3);
    await button("GitLab 알림").click();
    await hidden();
    await page.getByText(/Add webhook/).waitFor();
    assert.equal(await page.getByRole("region", {name:"GitLab 알림 설정"}).getByRole("link", {name:"형상관리",exact:true}).getAttribute("href"),
      "/dashboard?tab=scm&space=" + workspace);
    await responsive("git-guide");
    await button("Claude Code 연동").click();
    await hidden();
    deny = "/me/token";
    await button("등록 명령 보기").click();
    await page.getByText(/토큰을 불러오지 못했어요/).waitFor();
    await hidden();
    deny = "";
    await button("내 토큰").click();
    await page.getByText("ABCD2345",{exact:true}).waitFor();
    await button("토큰 숨기기").click();
    await hidden();
    const before = tokens;
    scm = off;
    base = null;
    await page.reload();
    await page.getByText(/MCP 접속 주소가 없어요/).waitFor();
    assert.equal(await button("GitLab 알림").count(),0);
    await go("/admin?tab=mcp");
    await work.waitFor();
    assert.equal(await git.count(),0);
    await work.click();
    await editor.getByRole("textbox").waitFor();
    await button("닫기").click();
    state.enabled = false;
    await page.reload();
    await button("재개").waitFor();
    manage = false;
    await page.reload();
    await page.getByText(/MCP 관리를 사용할 수 없어요/).waitFor();
    await go("/dashboard?tab=guide");
    await page.getByText("사용 가능한 연동이 없어요.").waitFor();
    scm = {...on, scm_type:"github", capabilities:["issues","projects"]};
    await go("/dashboard?tab=guide&space=" + workspace);
    await page.getByText("현재 연결에서 제공하는 연동 가이드가 없어요.").waitFor();
    assert.equal(await button("연동 가이드").count(),0);
    assert.equal(await page.locator('button[aria-current="page"]').count(),0);
    assert.equal(await page.getByRole("link", {name:"업무 홈으로 이동"}).getAttribute("href"), "/workspaces?space=" + workspace);
    assert.equal(await button("내 토큰").count(),0);
    assert.equal(tokens,before);
    assert.deepEqual(errors,[]);
    console.log("MCP controls, guide editing, scope and webhook instructions passed.");
  } finally { await browser.close(); }
}
run().catch(error => {console.error(error);process.exitCode=1;});
