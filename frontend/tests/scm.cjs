const assert = require("node:assert/strict");
const { chooseDate } = require("./date-picker.cjs");
const { respondToConfirmation } = require("./confirm-dialog.cjs");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const dist = path.resolve(process.env.BUILD_DIR || path.join(__dirname, "..", ".next"));
  const origin = "https://scm.test";
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({viewport:{width:360,height:900}});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "offline"));
    const off = {enabled:false,configured:false,connected:false,can_manage:false};
    let scm = {...off,enabled:true,configured:true,connected:true};
    const repo = {project_id:"42",path:"team/example",name:"example",favorite:false,accessible:true,open_issues_count:17};
    const issue = {id:8,iid:7,project_id:42,title:"보드 이슈",state:"opened",labels:[],assignees:[],assignee_ids:[],
      web_url:"https://git.test/team/example/-/issues/7",description:"이슈 본문",created_at:"2026-12-17T02:00:00Z",updated_at:"2026-12-17T02:00:00Z"};
    const wiki = {slug:"docs/start",title:"사용 안내",content:"위키 본문"};
    const milestone = {id:3,title:"첫 출시",state:"active",web_url:"javascript:void(0)"};
    const notes = [];
    let denied = "";
    let failedWrite = "";
    const writes = [];
    let valid = true;
    let provider = "gitlab";
    let calls = 0;
    const githubRequests = [];
    let repos = [repo];
    await page.route("**/*", route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) return route.fulfill({path:path.join(dist,url.pathname.slice(7))});
      if (url.pathname === "/dashboard") return route.fulfill({path:path.join(dist,"server/app/dashboard.html"),contentType:"text/html; charset=utf-8"});
      const reply = (json,status=200) => route.fulfill({json,status});
      if (!url.pathname.startsWith("/api/")) return reply({},404);
      const api = url.pathname.slice(5);
      if (api === "workspaces") return reply([{id:"personal",kind:"personal",name:"나의 공간",role:"owner"}]);
      const method = req.method();
      if (provider === "github" && api.startsWith("me/scm/")) {
        githubRequests.push(method + " " + api);
        const personal = api === "me/scm/credential" || /^me\/scm\/repos(?:\/\d+)?$/.test(api);
        if (/\/(?:wikis|members|webhook)(?:\/|$)/.test(api) || (method !== "GET" && !personal)) {
          return reply({ detail: "Operation is not supported by GitHub" }, 400);
        }
      }
      if (api.startsWith("me/scm/")) calls++;
      if (api === denied) return reply({detail:"sensitive response"},403);
      const body = req.postDataJSON();
      if (method !== "GET" && api.startsWith("me/scm/")) writes.push({ api, method, body });
      if (failedWrite === api && method !== "GET") return reply({ detail: "sensitive response" }, 502);
      switch (api) {
        case "me": return reply({id:"self",name:"나",role:"user"});
        case "features": return reply({scm,llm:off,mcp:off});
        case "me/notifications/unread_count": return reply({count:0});
        case "me/scm/credential":
          if (req.method() === "POST") {
            if (provider === "github") {
              assert.equal(body.scm_type,"github");
              assert.equal(body.base_url,"https://github.com");
            }
            if (body.pat !== "test-only") return reply({detail:body.pat},400);
            scm.connected = true;
            valid = true;
          } else if (req.method() === "DELETE") {
            scm.connected = false;
            return route.fulfill({status:204});
          }
          return reply({...scm,valid,username:"tester",scm_type:provider,
            ...(provider === "github" ? { base_url:"https://github.com",capabilities:["projects","issues","notes","milestones"] } : {})});
        case "me/scm/repos":
          if (method === "POST") {
            assert.equal(String(body.project_id),"43");
            const added = {project_id:"43",path:"team/other",name:"other",favorite:false,accessible:true};
            repos = [...repos,added];
            return reply(added,201);
          }
          assert.equal(url.searchParams.get("verify"),"true");
          return reply({items:repos});
        case "me/scm/repos/43":
          assert.equal(method,"DELETE");
          repos = repos.filter(row => row.project_id !== "43");
          return route.fulfill({status:204});
        case "me/scm/repos/42":
          assert.equal(req.method(),"PATCH");
          repo.favorite = body.favorite;
          return reply(repo);
        case "me/scm/projects": return reply({items:[{id:43,path:"team/other",name:"other"}],next_page:null,total_pages:1});
        case "me/scm/issues": return reply({items:[issue],next_page:null,total_pages:1});
        case "me/scm/issues/42/7":
          if (method === "PUT") Object.assign(issue, { description: body.description });
          return reply(issue);
        case "me/scm/issues/42/7/state":
          assert.equal(body.action,"close");
          issue.state = "closed";
          repo.open_issues_count--;
          return reply(issue);
        case "me/scm/issues/42/7/notes":
          if (req.method() === "POST") notes.push({id:1,body:body.body,author:"동료",created_at:issue.created_at});
          return reply({items:notes});
        case "me/scm/members": return reply({items:[]});
        case "me/scm/milestones":
          if (req.method() === "POST") {
            assert.deepEqual(body,{project_id:"42",milestone_id:3,state_event:"close"});
            milestone.state = "closed";
          }
          return reply({items:[milestone]});
        case "me/scm/wikis":
          if (req.method() === "POST") {
            assert.equal(body.slug,wiki.slug);
            wiki.content = body.content;
            return reply(wiki);
          }
          return reply(url.searchParams.get("slug") === wiki.slug ? wiki : {items:[wiki]});
        default: errors.push(api); return reply({},404);
      }
    });
    const go = tab => page.goto(origin + "/dashboard?tab=" + tab);
    const button = name => page.getByRole("button",{name});
    const exact = name => page.getByRole("button",{name,exact:true});
    const visibleText = text => page.getByText(text,{exact:true}).first().waitFor();
    async function responsive(view, modal) {
      for (const width of [360,768,1440]) {
        await page.setViewportSize({width,height:900});
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),view+" overflow "+width);
        if (modal) {
          await modal.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const box = await modal.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 900,
            view + " dialog outside viewport at " + width);
        }
        if (process.env.SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,view+"-"+width+".png"),
          fullPage:!modal,animations:"disabled"});
      }
      await page.setViewportSize({width:360,height:900});
    }
    await go("scm");
    await visibleText("team/example");
    await responsive("scm-panel");
    await exact("team/example 즐겨찾기").click();
    await exact("team/example 즐겨찾기 해제").waitFor();
    denied = "me/scm/repos/42";
    await exact("team/example 즐겨찾기 해제").click();
    await visibleText("레포와 프로젝트에 접근할 수 없어요.");
    assert.doesNotMatch(await page.locator("body").innerText(),/team\/|sensitive response/);
    denied = "";
    repos = [repo,{project_id:"43",path:"hidden/path",accessible:false},{project_id:"44",path:"unknown/path"}];
    await go("scmmanage");
    await exact("보드 이슈").click();
    await page.getByText("이슈 본문").waitFor();
    assert.doesNotMatch(await page.locator("body").innerText(),/hidden\/|unknown\//);
    const composeNote = exact("댓글 작성");
    const noteDialog = page.getByRole("dialog", { name: "Git 댓글 작성", exact: true });
    const noteInput = noteDialog.getByRole("textbox", { name: "댓글 내용" });
    await composeNote.click();
    await noteInput.and(page.locator(":focus")).waitFor();
    await noteInput.fill("검증 댓글");
    await page.keyboard.press("Escape");
    await composeNote.and(page.locator(":focus")).waitFor();
    await composeNote.click();
    assert.equal(await noteInput.inputValue(), "검증 댓글");
    await responsive("scm-comment", noteDialog);
    failedWrite = "me/scm/issues/42/7/notes";
    await exact("댓글 등록").click();
    await noteDialog.getByRole("alert").getByText("댓글을 등록하지 못했어요.").waitFor();
    assert.equal(await noteInput.inputValue(), "검증 댓글");
    failedWrite = "";
    await exact("댓글 등록").click();
    await noteDialog.waitFor({ state: "hidden" });
    await composeNote.and(page.locator(":focus")).waitFor();
    await visibleText("검증 댓글");
    assert.equal(notes.length, 1);
    const gitIssue = page.getByRole("dialog", { name: "새 Git 이슈", exact: true });
    await exact("+ 새 이슈").click();
    await gitIssue.getByRole("textbox", { name: "제목", exact: true }).waitFor();
    await responsive("scm-new-issue", gitIssue);
    await gitIssue.getByRole("button", { name: "취소", exact: true }).click();
    await exact("+ 새 이슈").and(page.locator(":focus")).waitFor();
    await page.getByText("이슈 본문", { exact: true }).waitFor();
    await exact("수정").click();
    const editIssue = page.getByRole("dialog", { name: "Git 이슈 수정", exact: true });
    await editIssue.getByRole("textbox", { name: "제목", exact: true }).and(page.locator(":focus")).waitFor();
    await editIssue.getByPlaceholder("본문(선택)").fill("이슈 내용 변경");
    failedWrite = "me/scm/issues/42/7";
    await editIssue.getByRole("button", { name: "저장", exact: true }).click();
    await editIssue.getByRole("alert").getByText("이슈를 수정하지 못했어요.").waitFor();
    assert.equal(await editIssue.getByPlaceholder("본문(선택)").inputValue(), "이슈 내용 변경");
    failedWrite = "";
    await editIssue.getByRole("button", { name: "저장", exact: true }).click();
    await editIssue.waitFor({ state: "hidden" });
    await visibleText("이슈 내용 변경");
    assert.equal(writes.filter(write => write.api === "me/scm/issues/42/7").length, 2);
    await responsive("scm-issues");
    await exact("닫기").click();
    await exact("다시 열기").waitFor();
    await button(/team\/example.*16/).waitFor();
    await exact("마일스톤").click();
    await page.getByText("첫 출시",{exact:true}).waitFor();
    assert.equal(await page.locator('a[href^="javascript:"]').count(),0);
    const mile = page.getByRole("dialog", { name: "새 마일스톤", exact: true });
    await exact("+ 새 마일스톤").click();
    const mileTitle = mile.getByRole("textbox", { name: "제목", exact: true });
    await mileTitle.and(page.locator(":focus")).waitFor();
    await mileTitle.fill("신규 일정");
    await chooseDate(mile.getByLabel("시작", { exact: true }), "2030-01-10");
    await chooseDate(mile.getByLabel("마감", { exact: true }), "2030-01-09");
    await mile.getByRole("alert").getByText("마감일을 시작일과 같거나 그 이후로 지정해 주세요.").waitFor();
    assert.ok(await mile.getByRole("button", { name: "생성", exact: true }).isDisabled());
    await chooseDate(mile.getByLabel("마감", { exact: true }), "2030-01-11");
    assert.ok(await mile.getByRole("button", { name: "생성", exact: true }).isEnabled());
    await responsive("scm-new-milestone", mile);
    await page.keyboard.press("Escape");
    await exact("+ 새 마일스톤").and(page.locator(":focus")).waitFor();
    assert.ok(!writes.some(write => write.api === "me/scm/milestones" && write.method !== "GET"));
    await exact("닫기").click();
    await exact("다시 열기").waitFor();
    await responsive("scm-milestone");
    await exact("위키").click();
    await exact("사용 안내").click();
    await page.getByText("위키 본문").waitFor();
    await exact("수정").click();
    const editWiki = page.getByRole("dialog", { name: "위키 페이지 수정", exact: true });
    await editWiki.getByPlaceholder("내용(Markdown)").fill("위키 변경");
    await responsive("scm-edit-wiki", editWiki);
    await editWiki.getByRole("button", { name: "저장", exact: true }).click();
    await editWiki.waitFor({ state: "hidden" });
    await visibleText("위키 변경");
    await exact("+ 새 페이지").click();
    await page.getByRole("dialog", { name: "새 위키 페이지", exact: true })
      .getByRole("button", { name: "취소", exact: true }).click();
    await exact("+ 새 페이지").and(page.locator(":focus")).waitFor();
    await visibleText("위키 변경");
    await responsive("scm-wiki");
    denied = "me/scm/issues";
    await exact("이슈").click();
    await visibleText("저장소 접근 권한을 확인할 수 없어요.");
    assert.doesNotMatch(await page.locator("body").innerText(),/team\/|16|보드 이슈|이슈 내용 변경|위키 변경|sensitive response/);
    denied = "";
    repos = [];
    await exact("다시 시도").click();
    await visibleText("형상관리에서 작업할 저장소를 등록해 주세요.");
    valid = false;
    await exact("다시 시도").click();
    await page.getByText(/토큰이 만료/).waitFor();
    const before = calls;
    scm = {...scm,connected:false};
    await go("scmmanage");
    await exact("형상관리로 이동").waitFor();
    scm = off;
    for (const tab of ["scm","scmmanage"]) {
      await go(tab);
      await visibleText("이 설치에서는 Git 연동을 사용하지 않아요.");
      assert.equal(await button(/형상관리|Git 보드/).count(),0);
    }
    assert.equal(calls,before);
    scm = {...off,enabled:true,configured:true};
    await go("scm");
    const pat = page.getByLabel("개인 액세스 토큰",{exact:true});
    assert.equal(await pat.getAttribute("type"),"password");
    await pat.fill("invalid-test-token");
    await exact("연결").click();
    await page.getByText(/Git 계정을 연결하지 못했어요/).waitFor();
    assert.equal(await pat.inputValue(),"");
    assert.doesNotMatch(await page.locator("body").innerText(),/invalid-test-token/);
    await pat.fill("test-only");
    await exact("연결").click();
    await exact("연결 해제").waitFor();
    await exact("연결 해제").click();
    await respondToConfirmation(page, /저장된 토큰을 삭제할까요/);
    await pat.waitFor();
    assert.equal(scm.connected,false);

    issue.description = "이슈 본문";
    provider = "github";
    repos = [repo];
    await go("scm");
    await pat.fill("test-only");
    await exact("연결").click();
    await exact("연결 해제").waitFor();
    await visibleText("team/example");
    assert.equal(await exact("team/example 알림 켜기").count(),0);
    await exact("team/other 추가").click();
    await exact("team/other 제거").waitFor();
    await exact("team/other 제거").click();
    await respondToConfirmation(page, /이 레포를 목록에서 제거할까요/);
    await exact("team/other 추가").waitFor();
    await go("scmmanage");
    await page.getByText(/GitHub.*읽기 전용/).first().waitFor();
    await exact("보드 이슈").click();
    const detail = page.getByRole("region",{name:"Git 이슈 상세"});
    await detail.getByText("이슈 본문",{exact:true}).waitFor();
    await detail.getByText("검증 댓글",{exact:true}).waitFor();
    assert.equal(await exact("위키").count(),0);
    assert.equal(await button(/새 이슈/).count(),0);
    assert.equal(await detail.getByRole("button",{name:"다시 열기",exact:true}).count(),0);
    assert.equal(await detail.getByRole("button",{name:"수정",exact:true}).count(),0);
    assert.equal(await composeNote.count(),0);
    await exact("마일스톤").click();
    await visibleText("첫 출시");
    assert.equal(await button(/새 마일스톤/).count(),0);
    assert.equal(await exact("다시 열기").count(),0);
    assert.ok(githubRequests.includes("POST me/scm/repos"));
    assert.ok(githubRequests.includes("DELETE me/scm/repos/43"));
    for (const path of ["projects","issues","issues/42/7/notes","milestones"]) {
      assert.ok(githubRequests.includes("GET me/scm/" + path),path + " was not loaded");
    }
    assert.ok(githubRequests.every(request => /^(?:GET me\/scm\/(?:credential|repos|projects|issues(?:\/42\/7(?:\/notes)?)?|milestones)|POST me\/scm\/(?:credential|repos)|DELETE me\/scm\/repos\/43)$/.test(request)),
      "Unsupported GitHub request: " + githubRequests.join(", "));
    await responsive("scm-github");
    assert.deepEqual(errors,[]);
    console.log("GitLab panel, issues, milestones, wiki and GitHub read-only capabilities passed.");
  } finally {
    await browser.close();
  }
}
run().catch(error => {console.error(error);process.exitCode=1;});
