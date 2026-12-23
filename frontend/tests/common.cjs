"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const dist = path.resolve(process.env.BUILD_DIR || path.join(__dirname, "..", ".next"));
  const origin = "https://common.test";
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "offline"));
    const off = { enabled:false, configured:false, connected:false, can_manage:false };
    const stamp = "2026-12-17T02:00:00Z";
    const notices = ["공지 사항","공유 알림"].map((title,i)=>({
      id:String(i),title,read:false,type:"share_received",created_at:stamp,link:i?"/dashboard?tab=collab":"javascript:void(0)",
    }));
    const count = () => notices.filter(n=>!n.read).length;
    let hidden = false;
    let denied = "";
    let pinCalls = 0;
    let refuseRead = false;
    let failRead = false;
    await page.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) return route.fulfill({path:path.join(dist,url.pathname.slice(7))});
      if (url.pathname === "/dashboard") return route.fulfill({
        path:path.join(dist,"server/app/dashboard.html"),contentType:"text/html; charset=utf-8"});
      const reply = (json,status=200) => route.fulfill({json,status});
      if (!url.pathname.startsWith("/api/")) return reply({},404);
      const api = url.pathname.slice(4);
      const body = request.postDataJSON();
      if (api === denied) return reply({detail:"private API message"},403);
      switch (api) {
        case "/workspaces": return reply([{id:"personal",kind:"personal",name:"나의 공간",role:"owner"}]);
        case "/me": return reply({id:"self",display_name:"사용자",login_id:null,role:"user"});
        case "/features": return reply({llm:off,scm:off,mcp:off});
        case "/me/notifications/unread_count": return reply({count:count()});
        case "/me/notifications": return reply({items:notices,unread:count(),next_cursor:null});
        case "/me/notifications/0/read":
        case "/me/notifications/read-all":
          assert.equal(request.method(),"POST");
          if (failRead) return reply({},500);
          if (refuseRead) return reply({ok:false});
          notices[0].read = true;
          if (api.endsWith("read-all")) notices[1].read = true;
          return reply({ok:true});
        case "/shares/received": return reply(url.searchParams.get("kind")==="summary" && (url.searchParams.get("hidden")==="true")===hidden ?
          [{id:"record",share_id:"share",title:"공유 제목",summary:"공유 본문",owner_name:"동료",hidden}] : []);
        case "/shares/share/hidden":
          assert.equal(request.method(),"PATCH");
          hidden = body.hidden;
          return route.fulfill({status:204});
        case "/summaries": case "/favorites": return reply({items:[],next_cursor:null});
        case "/issues/counts": return reply({open:16,done:0,shared:0});
        case "/issues": {
          const next = !!url.searchParams.get("cursor");
          const items = Array.from({length:next?1:15},(_,i)=>({id:"i"+i,title:"페이지 항목 "+(next?16:i+1),created_at:stamp,opened_at:stamp,status:"open",priority:"high"}));
          return reply({items,next_cursor:next?null:"next"});
        }
        case "/auth/change-pin":
          pinCalls++;
          assert.deepEqual(body,{old_pin:"012345",new_pin:"098765"});
          return reply({ok:true,access_token:"new-session"});
        default: errors.push(api); return reply({},404);
      }
    });
    const button = name => (name.startsWith("알림") ? page.getByRole("main") : page).getByRole("button",{name,exact:true});
    const text = name => page.getByText(name,{exact:true});
    const go = tab => page.goto(origin+"/dashboard?tab="+tab);
    await go("issues");
    async function responsive(view) {
      for (const width of [360,768,1440]) {
        await page.setViewportSize({width,height:900});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),view+" overflow "+width);
        if (view === "pin") {
          const box = await modal.boundingBox();
          assert.ok(box && box.x >= 15 && box.x + box.width <= width - 15, "PIN dialog edge spacing " + width);
          if (width === 360) {
            const size = await modal.locator("input").first().evaluate(el => getComputedStyle(el).fontSize);
            assert.equal(size, "16px", "mobile input font size");
          }
        }
        if (view === "notifications") {
          const box = await recent.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width, "최근 알림 화면 이탈 " + width);
        }
        if (process.env.SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,view+"-"+width+".png"),fullPage:true});
      }
    }
    await button("다음 페이지").click();
    await text("페이지 항목 16").first().waitFor();
    await button("이전 페이지").click();
    await text("페이지 항목 1").first().waitFor();
    await go("summaries");
    await page.getByRole("heading",{name:"공유 제목"}).waitFor();
    await text("공유 본문").waitFor();
    await responsive("received");
    await button("숨기기").click();
    const received = page.getByRole("region", {name:"공유받은 업무"});
    await received.locator('[data-slot="empty"]').getByText("표시할 공유 항목이 없어요.").waitFor();
    await received.getByRole("tab", {name:"숨긴 항목 1"}).click();
    await button("다시 보기").click();
    await received.locator('[data-slot="empty"]').getByText("숨긴 항목이 없어요.").waitFor();
    await received.getByRole("tab", {name:"받은 업무 1"}).click();
    await button("숨기기").waitFor();
    assert.equal(hidden,false);
    denied = "/shares/share/hidden";
    await button("숨기기").click();
    await page.getByText(/공유 항목을 변경하지 못했어요/).waitFor();
    assert.equal(await text("공유 제목").count(),0);
    denied = "";
    await button("다시 시도").click();
    await button("숨기기").waitFor();
    await button("알림, 읽지 않음 2개").click();
    const recent = page.getByRole("region",{name:"최근 알림"});
    await text("공지 사항").waitFor();
    assert.equal(await recent.getByRole("link").count(),1);
    assert.equal(await recent.getByRole("link").getAttribute("href"),"/dashboard?tab=collab");
    await responsive("notifications");
    await page.keyboard.press("Escape");
    assert.ok(await button("알림, 읽지 않음 2개").evaluate(el=>el===document.activeElement));
    await button("알림, 읽지 않음 2개").click();
    failRead = true;
    await button("모두 읽음").click();
    await recent.getByRole("alert").waitFor();
    assert.equal(count(),2);
    await button("알림, 읽지 않음 2개").waitFor();
    failRead = false;
    refuseRead = true;
    await text("공지 사항").click();
    await text("알림을 확인할 수 없어요.").waitFor();
    assert.equal(await text("공지 사항").count(),0);
    refuseRead = false;
    await button("다시 시도").click();
    await text("공지 사항").click();
    await button("알림, 읽지 않음 1개").waitFor();
    await button("모두 읽음").click();
    await button("알림").waitFor();
    assert.equal(count(),0);
    await button("알림").click();
    await go("notifications");
    notices[0].read = false;
    await page.reload();
    const list = page.getByRole("list",{name:"계정 알림 목록"});
    await button("알림, 읽지 않음 1개").waitFor();
    denied = "/me/notifications/0/read";
    await list.getByRole("button",{name:"공지 사항 읽음 처리"}).click();
    await text("알림을 확인할 수 없어요.").waitFor();
    await button("알림").waitFor();
    assert.equal(await list.count(),0);
    denied = "";
    await button("다시 시도").click();
    await list.getByRole("button",{name:"공지 사항 읽음 처리"}).click();
    await button("알림").waitFor();
    assert.equal(count(),0);
    await button("PIN 변경").click();
    const modal = page.getByRole("dialog",{name:"PIN 변경"});
    await modal.waitFor();
    const overlay = page.locator('[data-slot="dialog-overlay"]');
    await overlay.waitFor();
    assert.equal(await overlay.evaluate(el => getComputedStyle(el).backgroundColor),
      "rgba(25, 31, 40, 0.4)", "PIN dialog must use the product backdrop");
    await responsive("pin");
    await page.keyboard.press("Escape");
    await modal.waitFor({state:"hidden"});
    await button("PIN 변경").and(page.locator(":focus")).waitFor();
    await button("PIN 변경").click();
    const pins = modal.locator('input[type="password"]');
    await pins.first().fill("12abc");
    assert.equal(await pins.first().inputValue(),"12");
    assert.ok(await button("변경").isDisabled());
    denied = "/auth/change-pin";
    await pins.first().fill("012345");
    await pins.last().fill("098765");
    await button("변경").click();
    await modal.getByRole("alert").waitFor();
    assert.equal(await pins.last().inputValue(),"");
    assert.equal(await page.evaluate(()=>localStorage.getItem("wm_jwt")),"offline");
    assert.doesNotMatch(await modal.innerText(),/private API message/);
    denied = "";
    await pins.first().fill("012345");
    await pins.last().fill("098765");
    await button("변경").click();
    await button("닫기").click();
    assert.equal(pinCalls,1);
    assert.equal(await page.evaluate(()=>localStorage.getItem("wm_jwt")),"new-session");
    assert.deepEqual(errors,[]);
    console.log("Pagination, received summaries, notifications and PIN replacement passed.");
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
