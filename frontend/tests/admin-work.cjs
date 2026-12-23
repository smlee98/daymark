const { chooseDate } = require("./date-picker.cjs");
// Offline production build: see tests/admin-user-layout.fixture for the dynamic user route.
const assert = require("node:assert/strict");
const { respondToConfirmation } = require("./confirm-dialog.cjs");
const { chooseOption, selectedValue } = require("./radix-select.cjs");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const dist = path.resolve(process.env.BUILD_DIR || path.join(__dirname, "..", ".next"));
  const origin = "https://admin.test";
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({viewport:{width:360,height:900}});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "offline"));
    const off = {enabled:false,configured:false,connected:false,can_manage:false};
    const user = {user_id:"offline-user",display_name:"테스트 직원",role:"user",summaries:32,
      issues_opened:4,issues_resolved:2,goals_set:6,goals_achieved:1,last_active_at:null};
    const period = {period_start:"2026-12-01",period_end:"2026-12-07"};
    const stamp = "2026-12-05T01:00:00Z";
    const cell = {report_id:"saved",model:"model",generated_at:stamp,has_docx:true};
    const section = {...period,label:"첫 주",reports:{[user.user_id]:cell}};
    const detail = "/admin/users/" + user.user_id;
    let denied = "";
    let downloadFailed = false;
    let longReport = true;
    let excluded = false;
    let adminRole = "admin";
    let mcp = off;
    let llm = off;
    const generated = [];
    let reportOptions;
    let aiFailure = false;
    const reportMethods = [];
    const account = {id:user.user_id,display_name:user.display_name,status:"active",role:"user",login_id:"staff",
      summaries_total:32,open_issues:2,active_goals:5,mcp_opted_in:true};
    const workQueries = [];
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) return route.fulfill({path:path.join(dist,url.pathname.slice(7).replace("%5Bid%5D","[id]"))});
      if (["/admin",detail].includes(url.pathname)) return route.fulfill({
        path:path.join(dist,"server/app",url.pathname.slice(1)+".html"),contentType:"text/html; charset=utf-8"});
      const reply = (json,status=200) => route.fulfill({json,status});
      if (!url.pathname.startsWith("/api/")) return reply({},404);
      const api = url.pathname.slice(4);
      if (api === denied) return reply({detail:"sensitive error"},403);
      const item = {id:"record",created_at:stamp,description:"상세 내용",priority:"high",source:"manual",work_date:"2026-12-04"};
      switch (api) {
        case "/me": return reply({id:"self",name:"관리자",role:adminRole});
        case "/features": return reply({scm:off,llm,mcp});
        case "/auth/options": return reply({registration:"invite"});
        case "/me/notifications/unread_count": return reply({count:0});
        case "/admin/dashboard": return reply({...period,period_type:url.searchParams.get("period"),rows:excluded?[]:[user]});
        case "/admin/users": return reply([account]);
        case detail: {
          assert.equal(route.request().method(),"PATCH");
          Object.assign(account,route.request().postDataJSON());
          return reply(account);
        }
        case detail+"/rotate-token": return reply({token:"test-only-new-token"});
        case detail+"/work":
          workQueries.push([url.searchParams.get("period"),url.searchParams.get("date")]);
          return reply({...period,summaries:[],issues:[],goals:[]});
        case detail+"/issues": return reply({items:url.searchParams.get("status").startsWith("open") ?
          [{...item,title:"업무 이슈",status:"open"}]:[],next_cursor:null});
        case detail+"/goals": return reply({items:url.searchParams.get("status")==="active" ?
          [{...item,title:"업무 목표",status:"active"}]:[],next_cursor:null});
        case detail+"/summaries": return reply({items:[{...item,title:"업무 기록",summary:"상세 내용"}],next_cursor:"next"});
        case "/admin/reports/overview":
          return reply({month:url.searchParams.get("month"),users:[user],weeks:[section],monthly:section,report_options:reportOptions});
        case "/admin/reports/basic":
        case "/admin/reports/generate":
          generated.push(route.request().postDataJSON());
          reportMethods.push(api);
          if (api.endsWith("/generate") && aiFailure) return reply({detail:"provider unavailable"},502);
          section.reports[user.user_id] = cell;
          return reply({...cell,...period,id:"saved",period_type:"monthly",content_md:"월간 본문"});
        case "/admin/reports/saved": return reply({...cell,...period,id:"saved",period_type:"weekly",content_md:"보고서 본문" + (longReport ? "\n" + "다음 줄\n".repeat(60) + "긴".repeat(320) : "")});
        case "/admin/reports/saved/download.docx":
          return reply({detail:"sensitive error"},downloadFailed ? 502 : 403);
        default: errors.push(api); return reply({},404);
      }
    });
    const button = name => page.getByRole("button",{name,exact:true});
    const text = name => page.getByText(name,{exact:true}).first();
    const cleared = async () => assert.doesNotMatch(await page.locator("body").innerText(),/테스트 직원|보고서 본문|업무 기록|상세 내용|sensitive error|test-only-new-token/);
    async function responsive(view) {
      for (const width of [360,768,1440]) {
        await page.setViewportSize({width,height:900});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),view+" overflow "+width);
        if (process.env.SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,view+"-"+width+".png"),fullPage:true});
      }
      await page.setViewportSize({width:360,height:900});
    }
    await page.goto(origin + "/admin?tab=dashboard");
    await page.getByText(/테스트 직원/).first().waitFor();
    await page.getByRole("heading", { name: "계정별 집계", exact: true }).waitFor();
    await page.setViewportSize({width:360,height:640});
    await button("메뉴 열기").click();
    const adminMenu = page.getByRole("dialog", { name: "설치 관리 메뉴", exact: true });
    const currentTab = adminMenu.getByRole("button", { name: "계정별 집계", exact: true });
    assert.equal(await currentTab.getAttribute("aria-current"), "page");
    await adminMenu.getByRole("button", { name: "계정 보고서", exact: true }).waitFor();
    assert.equal(await adminMenu.getByRole("link", { name: "기존 업무", exact: true }).count(), 0);
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, "admin-menu-360.png"), animations: "disabled" });
    await currentTab.click();
    await adminMenu.waitFor({state:"hidden"});
    await page.locator("main:focus").waitFor();
    await button("주별").click();
    await chooseDate(page.getByLabel("기준일"), "2026-12-04");
    await page.getByText(/테스트 직원/).first().waitFor();
    const href = await page.getByRole("link",{name:user.display_name}).getAttribute("href");
    assert.equal(href,detail+"?period=weekly&date=2026-12-04");
    await responsive("admin-dashboard");
    denied = "/admin/dashboard";
    await button("월별").click();
    await text("계정별 집계를 볼 수 없어요.").waitFor();
    await cleared();
    denied = "";
    await page.goto(origin + "/admin?tab=reports");
    const preview = page.getByRole("dialog", {name:"보고서 미리보기"});
    await button("보기").click();
    await preview.getByText(/^보고서 본문/).waitFor();
    await preview.getByRole("heading", {name:user.display_name}).and(page.locator(":focus")).waitFor();
    await responsive("admin-reports");
    assert.ok(await preview.locator('[data-slot="scroll-area-viewport"]').evaluate(el => {
      el.scrollTop = 120;
      return el.scrollTop > 0 && el.scrollWidth <= el.clientWidth;
    }));
    await page.keyboard.press("Escape");
    await preview.waitFor({state:"hidden"});
    await button("보기").and(page.locator(":focus")).waitFor();
    assert.equal(await button("전체 생성").count(),0);
    longReport = false;
    await button("보기").click();
    await preview.getByText("보고서 본문", {exact:true}).waitFor();
    downloadFailed = true;
    await preview.getByRole("button", {name:"DOCX 다운로드"}).click();
    await preview.getByRole("alert").getByText("파일을 다운로드하지 못했어요.").waitFor();
    downloadFailed = false;
    denied = "/admin/reports/saved/download.docx";
    await button("DOCX 다운로드").click();
    await text("보고서에 접근할 수 없어요.").waitFor();
    await cleared();
    denied = "";
    await button("다시 시도").click();
    await button("보기").waitFor();
    llm = {...off,enabled:true,configured:true,connected:true};
    await page.reload();
    await button("월간").click();
    await button("전체 생성").click();
    await button("전체 생성").waitFor();
    await page.waitForFunction(() => document.querySelector("button") && Array.from(document.querySelectorAll("button")).some(b=>b.textContent==="보기" && !b.disabled));
    assert.deepEqual(generated,[{user_id:user.user_id,period_type:"monthly",period_start:period.period_start,force:false}]);
    llm = off;
    section.reports[user.user_id] = null;
    reportOptions = {provider:"ollama",allow_report_data:false,ai_ready:false,schedule_mode:"basic",weekly_hour:19,monthly_hour:22,template:"brief"};
    await page.reload();
    await button("기본 보고서").waitFor();
    assert.equal(await button("기본 보고서").getAttribute("aria-pressed"),"true");
    assert.equal(await button("AI 보고서").isDisabled(),true);
    await page.getByText("자동 생성: 기본 보고서 · 매주 일요일 19시, 매월 말일 22시 (한국 시간)",{exact:true}).waitFor();
    assert.equal(await selectedValue(page.getByLabel("보고서 템플릿")),"brief");
    await button("생성").click();
    await preview.getByText("월간 본문", {exact:true}).waitFor();
    await page.keyboard.press("Escape");
    await button("보기").and(page.locator(":focus")).waitFor();
    assert.equal(reportMethods.at(-1),"/admin/reports/basic");
    assert.equal(generated.at(-1).template,"brief");
    assert.equal(await button("전체 생성").isDisabled(),true);
    await button("보기").click();
    await preview.getByText("보고서 본문", {exact:true}).waitFor();
    await preview.getByRole("button", {name:"보고서 미리보기 닫기"}).click();
    await button("보기").and(page.locator(":focus")).waitFor();
    assert.equal(generated.length,2);

    section.reports[user.user_id] = null;
    reportOptions = {...reportOptions,allow_report_data:true,ai_ready:true,schedule_mode:"off",template:"standard"};
    await page.reload();
    await button("AI 보고서").click();
    await page.getByText("자동 생성: 꺼짐",{exact:true}).waitFor();
    await page.getByText(/Ollama 서버에 업무 기록·이슈 내용/).waitFor();
    await button("전체 생성").click();
    await respondToConfirmation(page, /Ollama 서버로 업무 기록/, { cancel: true });
    await button("전체 생성").and(page.locator(":focus")).waitFor();
    assert.equal(generated.length,2);
    await chooseOption(page.getByLabel("보고서 템플릿"), "brief");
    await page.getByText(/Ollama 서버에 업무 건수/).waitFor();
    aiFailure = true;
    await button("전체 생성").click();
    await respondToConfirmation(page, /Ollama 서버로 업무 건수/);
    await text("1명 보고서를 만들지 못했어요. 개별 보고서로 다시 시도해 주세요.").waitFor();
    assert.deepEqual(reportMethods.slice(-1),["/admin/reports/generate"]);
    assert.equal(generated.length,3);
    assert.equal(await button("AI 보고서").getAttribute("aria-pressed"),"true");
    aiFailure = false;
    await button("전체 생성").click();
    await respondToConfirmation(page, /Ollama 서버로 업무 건수/);
    await button("보기").waitFor();
    assert.equal(reportMethods.at(-1),"/admin/reports/generate");
    assert.equal(generated.at(-1).template,"brief");
    await page.goto(origin + href);
    await page.getByRole("region",{name:"선택한 날짜 업무"}).waitFor();
    assert.deepEqual(workQueries.at(-1),["weekly","2026-12-04"]);
    assert.equal(await button("+ 업무 추가").count(),0);
    assert.equal(await page.getByRole("link",{name:"계정별 집계로"}).getAttribute("href"),"/admin?tab=dashboard&period=weekly&date=2026-12-04");
    const views = page.getByRole("group",{name:"업무 보기"});
    for (const [tab,title] of [["이슈","업무 이슈"],["목표","업무 목표"],["업무","업무 기록"]]) {
      await views.getByRole("button",{name:tab,exact:true}).click();
      const trigger = button(title+" 상세 보기");
      const record = page.getByRole("dialog", {name:"업무 상세",exact:true});
      assert.equal(await text("상세 내용").count(),0);
      await trigger.click();
      await record.getByRole("heading", {name:title,exact:true}).and(page.locator(":focus")).waitFor();
      await record.getByText("상세 내용", {exact:true}).waitFor();
      await responsive("admin-"+tab);
      await page.keyboard.press("Escape");
      await record.waitFor({state:"hidden"});
      await trigger.and(page.locator(":focus")).waitFor();
    }
    denied = detail+"/summaries";
    await button("더 보기").click();
    await text("이 사용자의 업무를 볼 수 없어요.").waitFor();
    await cleared();
    excluded = true;
    denied = "";
    await button("다시 시도").click();
    await text("계정별 집계에 포함되지 않는 계정이에요.").waitFor();
    await cleared();
    await page.goto(origin+"/admin?tab=users");
    await page.getByText(/테스트 직원/).first().waitFor();
    assert.equal(await button("MCP 토큰 재발급").count(),0);
    assert.equal(await page.getByLabel("테스트 직원 권한").count(),0);
    assert.equal(await button("계정 코드 발급").count(), 0);
    const searchUsers = page.getByRole("searchbox", { name: "사용자 검색" });
    await searchUsers.fill("없는계정");
    await text("조건에 맞는 사용자가 없어요.").waitFor();
    await button("검색 조건 초기화").click();
    await searchUsers.fill("STAFF");
    await button("비활성화").waitFor();
    await searchUsers.fill("");
    const statusFilter = page.getByLabel("계정 상태 필터");
    await chooseOption(statusFilter, "disabled");
    await text("조건에 맞는 사용자가 없어요.").waitFor();
    await button("검색 조건 초기화").click();
    const confirmation = page.getByRole("alertdialog");
    async function confirmUserAction() {
      await confirmation.getByText(/테스트 직원/).first().waitFor();
      await confirmation.getByRole("button", { name: "확인", exact: true }).click();
      await confirmation.waitFor({ state: "hidden" });
    }
    await button("비활성화").click();
    await confirmation.getByRole("button", { name: "취소" }).click();
    await button("비활성화").and(page.locator(":focus")).waitFor();
    assert.equal(account.status,"active");
    await button("비활성화").click();
    await confirmUserAction();
    await button("활성화").waitFor();
    assert.equal(account.status,"disabled");
    await button("활성화").click();
    await confirmUserAction();
    await button("비활성화").waitFor();
    mcp = {...off,enabled:true};
    adminRole = "root";
    await page.reload();
    const role = page.getByLabel("테스트 직원 권한");
    await role.waitFor();
    await responsive("admin-users");
    const codes = page.getByRole("dialog", {name: "계정 코드 발급", exact: true});
    await button("계정 코드 발급").click();
    await codes.getByRole("combobox", {name:"코드 용도"}).waitFor();
    await chooseOption(codes.getByLabel("코드 용도"), "email");
    await codes.getByLabel("확인할 로그인 이메일").fill("dummy@example.org");
    await page.keyboard.press("Escape");
    await button("계정 코드 발급").and(page.locator(":focus")).waitFor();
    await button("계정 코드 발급").click();
    await codes.getByLabel("코드 용도").waitFor();
    assert.equal(await codes.getByLabel("확인할 로그인 이메일").count(), 0);
    await button("취소").click();
    await role.press("Space");
    await page.getByRole("option", { name: "사용자", exact: true }).and(page.locator(":focus")).waitFor();
    await page.keyboard.press("ArrowDown");
    await page.getByRole("option", { name: "관리자", exact: true }).and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Enter");
    await confirmation.waitFor();
    await confirmation.getByRole("button", { name: "취소" }).and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await role.and(page.locator(":focus")).waitFor();
    assert.equal(await selectedValue(role), "user");
    assert.equal(account.role, "user");
    const updated = page.waitForResponse(r=>r.url().endsWith("/api/admin/users"));
    await chooseOption(role, "admin");
    await confirmUserAction();
    await updated;
    assert.equal(account.role,"admin");
    await button("MCP 토큰 재발급").click();
    await confirmUserAction();
    await text("test-only-new-token").waitFor();
    await page.getByRole("dialog", { name: "새 MCP 토큰" }).waitFor();
    await button("토큰 숨기기").click();
    assert.equal(await text("test-only-new-token").count(),0);
    denied = detail;
    await button("비활성화").click();
    await confirmUserAction();
    await text("사용자 관리 권한을 확인할 수 없어요.").waitFor();
    await cleared();
    assert.equal(await page.getByLabel("코드 용도").count(),0);
    assert.deepEqual(errors,[]);
    console.log("Admin dashboard, reports, detail, user actions, denied access and responsive layouts passed.");
  } finally { await browser.close(); }
}
run().catch(error => {console.error(error);process.exitCode=1;});
