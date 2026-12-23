// Offline production bundle, synthetic workspace only.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

const dist = path.resolve(process.env.BUILD_DIR ?? path.join(__dirname, "..", ".next"));
const origin = "https://work-links.test";
const base = origin + "/workspaces?space=personal";
const day = "2026-12-23";
const completed = "2026-12-22T15:02:00Z"; // 23rd in Korea, 22nd in the browser's UTC timezone.

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width:360, height:820 }, timezoneId:"UTC" });
    await page.clock.setFixedTime(new Date("2026-12-22T15:30:00Z"));
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "test-only"));
    page.setDefaultTimeout(6500);
    const common = { mine:true, visibility:"private", links:[] };
    const tasks = [
      { ...common, id:"today", title:"오늘 마친 할 일", status:"done", done:true, priority:"normal", completed_at:completed, start_date:day, due_date:null },
      { ...common, id:"yesterday", title:"어제 마친 할 일", status:"done", done:true, priority:"normal", completed_at:"2026-12-22T14:30:00Z", start_date:null, due_date:null },
      { ...common, id:"other", title:"다른 사람이 마친 할 일", status:"done", done:true, priority:"normal", completed_at:completed, mine:false, start_date:null, due_date:null },
    ];
    const records = [
      { ...common, id:"issue", kind:"issue", title:"원본 이슈", body:null, date:null, status:"open", collection_id:"project" },
      { ...common, id:"resolved", kind:"issue", title:"오늘 해결한 이슈", body:null, date:null, status:"resolved", completed_at:completed },
    ];
    const writes = [], errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const req = route.request(), url = new URL(req.url()), key = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (key.startsWith("/_next/static/")) return route.fulfill({ path:path.join(dist, key.slice(7)) });
      if (key === "/workspaces") return route.fulfill({ path:path.join(dist, "server/app/workspaces.html"), contentType:"text/html; charset=utf-8" });
      const reply = (json, status = 200) => route.fulfill({ json, status });
      if (key === "/api/me") return reply({ id:"self", name:"서윤", display_name:"서윤", role:"user", login_id:"me" });
      if (key === "/api/features") return reply({ scm:{}, llm:{}, mcp:{} });
      if (key === "/api/workspaces") return reply([{ id:"personal", name:"나의 공간", kind:"personal", role:"owner" }]);
      const [, , , , resource, id] = key.split("/");
      if (resource === "projects") return reply([{ id:"project", name:"결제 개선", user_ids:["self"] }]);
      const items = resource === "tasks" ? tasks : resource === "records" ? records : null;
      if (!items) return reply([], key.startsWith("/api/") ? 200 : 404);
      const method = req.method();
      if (method === "GET") return reply(items);
      const body = req.postDataJSON();
      writes.push({ resource, method, id, body });
      const row = method === "POST" ? {
        ...common, id:"added-" + writes.length, done:false, body:null, date:null, status:"recorded", ...body,
      } : items.find(row => row.id === id);
      if (!row) return reply({}, 404);
      if (method === "POST") items.push(row);
      for (const source of body.related ?? []) {
        const target = (source.kind === "task" ? tasks : records).find(row => row.id === source.id);
        if (!target) return reply({}, 404);
        row.links = [...row.links, { ...source, title:target.title }];
        target.links = [...target.links, { kind:row.kind ?? "task", id:row.id, title:row.title }];
      }
      return reply(row, method === "POST" ? 201 : 200);
    });
    const button = name => page.getByRole("button", { name, exact:true });
    const dialog = name => page.getByRole("dialog", { name, exact:true });
    const close = async panel => panel.waitFor({ state:"hidden" });
    await page.goto(base);
    await button("할 일 작성").click();
    const taskForm = dialog("할 일 작성");
    await taskForm.getByLabel("할 일 제목").fill("오늘 기본 일정");
    await taskForm.getByRole("button", {name:"할 일 추가"}).click();
    await close(taskForm);
    assert.equal(writes.at(-1).body.start_date, day);
    assert.equal(writes.at(-1).body.due_date, null);
    await page.getByRole("region", {name:"선택한 날짜의 할 일"}).getByText("오늘 기본 일정", {exact:true}).waitFor();

    await button("할 일 작성").click();
    await taskForm.getByLabel("할 일 제목").fill("날짜 없는 일정");
    await taskForm.getByRole("button", {name:"날짜 미정으로 두기"}).click();
    await taskForm.getByRole("button", {name:"할 일 추가"}).click();
    await close(taskForm);
    assert.equal(writes.at(-1).body.start_date, null);

    await page.goto(base + "&kind=issue&id=issue");
    const addRelated = button("관련 할 일 만들기");
    await addRelated.click();
    await taskForm.getByLabel("할 일 제목").fill("원인 재현");
    await taskForm.getByRole("button", {name:"할 일 추가"}).click();
    await close(taskForm);
    assert.deepEqual(writes.at(-1).body.related, [{kind:"issue", id:"issue"}]);
    assert.equal(writes.at(-1).body.collection_id, "project");
    await page.getByRole("link", {name:"할 일: 원인 재현"}).waitFor();
    await page.getByRole("link", {name:"할 일: 원인 재현"}).click();
    await button("관련 이슈 만들기").click();
    const issueForm = dialog("이슈 작성");
    await issueForm.getByLabel("기록 제목").fill("추가 원인");
    await issueForm.getByRole("button", {name:"기록 추가"}).click();
    await close(issueForm);
    assert.equal(writes.at(-1).body.kind, "issue");
    assert.deepEqual(writes.at(-1).body.related, [{kind:"task", id:"added-3"}]);

    await button("기존 업무 연결").click();
    const picker = dialog("기존 업무 연결");
    const search = picker.getByRole("combobox", {name:"연결할 업무 검색"});
    await search.fill("오늘 해결한");
    await picker.getByRole("option", {name:"이슈 · 오늘 해결한 이슈"}).click();
    await picker.getByRole("button", {name:"연결", exact:true}).click();
    await close(picker);
    assert.deepEqual(writes.at(-1).body.related, [{kind:"issue", id:"resolved"}]);

    await page.goto(base);
    await button("기록 작성").click();
    const journal = dialog("기록 작성");
    await journal.getByLabel("기록 제목").fill("완료한 업무 정리");
    const body = journal.getByLabel("내용 (선택)");
    await body.fill("직접 쓴 초안");
    await journal.getByRole("button", {name:"오늘 완료한 업무 불러오기"}).click();
    const imports = dialog("오늘 완료한 업무 불러오기");
    await imports.getByRole("checkbox", {name:"할 일 · 오늘 마친 할 일"}).check();
    await imports.getByRole("checkbox", {name:"이슈 · 오늘 해결한 이슈"}).check();
    assert.equal(await imports.getByRole("checkbox").count(), 2);
    await imports.getByRole("button", {name:"선택한 업무 불러오기"}).click();
    await close(imports);
    assert.match(await body.inputValue(), /오늘 마친 할 일/);
    const revert = journal.getByRole("button", {name:"불러오기 전으로 되돌리기"});
    const confirm = page.getByRole("alertdialog", {name:"작업 확인"});
    await revert.click();
    await confirm.getByRole("button", {name:"취소"}).click();
    await close(confirm);
    assert.match(await body.inputValue(), /오늘 마친 할 일/);
    await revert.click();
    await confirm.getByRole("button", {name:"확인", exact:true}).click();
    await close(confirm);
    assert.equal(await body.inputValue(), "직접 쓴 초안");
    assert.equal(await revert.count(), 0);
    await journal.getByRole("button", {name:"오늘 완료한 업무 불러오기"}).click();
    await imports.getByRole("checkbox", {name:"할 일 · 오늘 마친 할 일"}).check();
    await imports.getByRole("checkbox", {name:"이슈 · 오늘 해결한 이슈"}).check();
    await imports.getByRole("button", {name:"선택한 업무 불러오기"}).click();
    await close(imports);
    await body.fill("정리한 내용만 남겨요.");
    await journal.getByRole("button", {name:"기록 추가"}).click();
    await close(journal);
    assert.equal(writes.at(-1).body.body, "정리한 내용만 남겨요.");
    assert.deepEqual(writes.at(-1).body.related, [{kind:"task",id:"today"}, {kind:"issue",id:"resolved"}]);
    await page.goto(base + "&kind=task&id=yesterday");
    await button("업무일지에 기록").click();
    const quickJournal = dialog("업무일지 작성");
    assert.equal(await quickJournal.getByLabel("기록 제목").inputValue(), "어제 마친 할 일");
    assert.equal(await quickJournal.getByLabel("업무 날짜 (선택)", {exact:true}).getAttribute("value"), "2026-12-22");
    await quickJournal.getByLabel("기록 제목").fill("어제 작업 정리");
    await quickJournal.getByRole("button", {name:"기록 추가"}).click();
    await close(quickJournal);
    assert.equal(writes.at(-1).body.title, "어제 작업 정리");
    assert.equal(writes.at(-1).body.kind, "summary");
    assert.equal(writes.at(-1).body.date, "2026-12-22");
    assert.deepEqual(writes.at(-1).body.related, [{kind:"task",id:"yesterday"}]);
    await page.goto(base + "&kind=issue&id=resolved");
    await button("업무일지에 기록").click();
    assert.equal(await quickJournal.getByLabel("기록 제목").inputValue(), "오늘 해결한 이슈");
    await quickJournal.getByRole("button", {name:"오늘 완료한 업무 불러오기"}).click();
    await imports.getByRole("checkbox", {name:"할 일 · 오늘 마친 할 일"}).waitFor();
    assert.equal(await imports.getByRole("checkbox", {name:"이슈 · 오늘 해결한 이슈"}).count(), 0);
    await page.goto(base + "&kind=task&id=other");
    await page.getByRole("heading", {name:"다른 사람이 마친 할 일"}).waitFor();
    assert.equal(await button("업무일지에 기록").count(), 0);
    assert.deepEqual(errors, []);
    console.log("Work links: KST task defaults, undated override, both creation directions, existing link and editable journal import passed.");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
