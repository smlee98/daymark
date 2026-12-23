const { assertContentBounds } = require("./screen-geometry.cjs");
const { respondToConfirmation } = require("./confirm-dialog.cjs");
const { chooseDate } = require("./date-picker.cjs");
// Static browser smoke. Run after next build; no web/application/DB server is used.
const assert = require("node:assert/strict");
const { chooseOption, selectedValue } = require("./radix-select.cjs");
const path = require("node:path");
const { chromium } = require("playwright");

const origin = "https://work-manager.test";
const dist = path.resolve(process.env.BUILD_DIR ?? path.join(__dirname, "..", ".next"));

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    let failComment = true;
    page.on("pageerror", (error) => errors.push(error.message));
    const calls = [];
    let mcpEnabled = true;
    let scmConnected = false;
    let staleImport = true;
    let deniedImport = false;
    const mcpTokens = {};
    const reportLists = {};
    let staleReport = false;
    let denyWork = false;
    let failTaskUpdate = false;
    let failCompletion = false;
    const spaces = [{ id: "personal", name: "나의 공간", kind: "personal", role: "owner" }];
    const members = [{ user_id: "self", name: "나", role: "owner" }, { user_id: "peer", name: "동료", role: "member" },
      { user_id: "peer2", name: "다른 동료", role: "member" }];
    const audit = [];
    function auditChange(action, target, oldRole, newRole) {
      audit.unshift({
        id: `event-${audit.length}`, action, actor_id: "self", actor_name: "나",
        target_id: target.user_id, target_name: target.name, old_role: oldRole, new_role: newRole,
        created_at: "2026-12-17T01:00:00Z",
      });
    }
    const groups = { personal: { projects: [] }, studio: { teams: [], projects: [] }, partner: { teams: [], projects: [] } };
    const tasks = { personal: [], studio: [], partner: [] };
    const records = { personal: [], studio: [], partner: [] };
    records.partner.push({ id: "received-goal", kind: "goal", title: "받은 공동 목표",
      body: null, date: null, status: "active", visibility: "user", mine: false, legacy: true, can_complete: true });
    let receivedHidden = true;
    const bundle = [
      { id: "b0000000-0000-4000-8000-000000000001", kind: "issue", title: "묶음의 이슈" },
      { id: "b0000000-0000-4000-8000-000000000002", kind: "goal", title: "묶음의 목표" },
    ];
    const firstEdge = "b0000000-0000-4000-8000-000000000003";
    const replacedEdge = "b0000000-0000-4000-8000-000000000004";
    let personalEdge = firstEdge;
    const invalidBundle = [
      { id: "b0000000-0000-4000-8000-000000000005", kind: "issue", title: "불완전한 연결 목록" },
      { id: "b0000000-0000-4000-8000-000000000006", kind: "goal", title: "묶음의 다른 목표" },
    ];
    let showReview = false;
    const review = [
      { id: "old-summary", kind: "summary", title: "이전할 기록", blocked: false },
      { id: "linked-issue", kind: "issue", title: "연결된 이슈", blocked: true, reason: "Git과 연결된 기록이에요." },
      { id: "previous-member", kind: "goal", title: "이전 참여 이력이 있는 기록", blocked: true,
        reason: "현재 작성자와 공유 대상 외의 사용자 이력이 남아 있어요." },
      { ...invalidBundle[0], blocked: false, bundle: invalidBundle },
      { ...invalidBundle[1], blocked: false, bundle: invalidBundle, link_ids: [firstEdge, firstEdge] },
      ...bundle.map((entry) => ({ ...entry, blocked: false, bundle, link_ids: [firstEdge] })),
    ];
    let staleBundle = true;
    let staleShare = true;
    const shared = { id: "shared-issue", kind: "issue", title: "기존 공동 이슈", recipient_id: "peer",
      recipient_name: "동료", share_id: "share-id", blocked: false };
    let sharedImported = false;
    const multi = { id: "multi-goal", kind: "goal", title: "복수 공유 목표", blocked: false,
      recipient_id: null, share_id: null, recipients: [
        { recipient_id: "peer", recipient_name: "동료", share_id: "multi-first" },
        { recipient_id: "peer2", recipient_name: "다른 동료", share_id: "multi-second" },
      ] };
    const invalid = { ...multi, id: "invalid-multi", title: "불완전한 공유 업무", recipients: [multi.recipients[0]] };
    let multiImported = false;
    const connected = [
      { id: "connected-issue", kind: "issue", title: "연결 공유 이슈",
        recipients: [{ ...multi.recipients[0], share_id: "connected-first", hidden: true }] },
      { id: "connected-goal", kind: "goal", title: "연결 공유 목표",
        recipients: [{ ...multi.recipients[1], share_id: "connected-second" }] },
      { id: "connected-private", kind: "goal", title: "연결된 비공개 목표", private: true, recipients: [] },
    ];
    let linkIds = ["connected-link", "private-link"];
    let connectedImported = false;
    const connectedReview = (entry) => {
      const { recipients: [recipient], ...record } = entry;
      return { ...record, ...recipient, blocked: false, bundle: connected, link_ids: linkIds };
    };
    const brokenBundle = {
      ...connectedReview(connected[0]), id: "broken-bundle", title: "불완전한 공유 묶음", link_ids: [],
    };
    let failTeams = false;
    let failOverview = false;
    let failPreferences = false;
    let failPreferenceSave = false;
    const preferences = new Map();
    let installationRole = "user";
    await page.addInitScript(() => localStorage.setItem("wm_jwt", "test-only"));
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/_next/static/")) {
        return route.fulfill({ path: path.join(dist, url.pathname.replace(/^\/_next\//, "")) });
      }
      if (url.pathname === "/workspaces") {
        return route.fulfill({
          path: path.join(dist, "server", "app", request.headers().rsc === "1" ? "workspaces.rsc" : "workspaces.html"),
          contentType: request.headers().rsc === "1" ? "text/x-component" : "text/html; charset=utf-8",
        });
      }
      if (url.pathname === "/favicon.ico") return route.fulfill({ status: 204 });
      if (!url.pathname.startsWith("/api/")) return route.fulfill({ status: 404 });
      assert.equal(request.headers().authorization, "Bearer test-only");
      const method = request.method();
      const body = request.postDataJSON();
      const parts = url.pathname.split("/").slice(2);
      calls.push({ path: url.pathname, method, body });
      const reply = (value, status = 200) => route.fulfill({ json: value, status });
      if (url.pathname === "/api/me/scm/repos") {
        assert.equal(method, "GET");
        return reply({ items: [{ project_id: "42", path: "demo/repo", name: "repo" }] });
      }
      if (url.pathname === "/api/auth/social/links") return reply({linked:[]});
      if (url.pathname === "/api/auth/options") return reply({providers:[]});
      if (parts[0] === "me") return reply({ id: "self", role: installationRole, display_name: "나", name: "나", login_id: "mine" });
      if (parts[0] === "features") {
        const off = { enabled: false, configured: false, connected: false, can_manage: false };
        return reply({ scm: { ...off, enabled: scmConnected, configured: scmConnected, connected: scmConnected }, llm: off, mcp: { ...off, enabled: mcpEnabled, usable: mcpEnabled, opted_in: true } });
      }
      if (parts[0] !== "workspaces") return reply({ detail: "Unexpected test route" }, 404);
      const [, id, resource, item, relation, user] = parts;
      if (denyWork && id === "partner" && ["records", "tasks"].includes(resource)) {
        return reply({ detail: "접근 권한이 변경됐어요." }, 403);
      }
      if (resource === "issue-import") {
        assert.equal(method, "POST");
        assert.equal(body.project_id, "42");
        assert.notEqual(spaces.find(space => space.id === id)?.role, "guest");
        if (item === "preview") {
          if (deniedImport) return reply({ detail: "권한 변경" }, 403);
          assert.deepEqual(body, { project_id: "42", page: body.page });
          assert.ok([1, 2].includes(body.page));
          return reply({
            provider: "github", snapshot: id + "-" + body.page, next_page: body.page === 1 ? 2 : null,
            items: body.page === 1 ? [
              { iid: 8, title: "외부 추적 이슈", description: "외부 이슈 본문", imported: false },
              { iid: 9, title: "기존 복사본", description: null, imported: true },
            ] : [],
          });
        }
        assert.equal(item, "confirm");
        assert.equal(id, "personal");
        assert.deepEqual(body, { project_id: "42", page: 1, snapshot: "personal-1", iids: [8] });
        if (staleImport) {
          staleImport = false;
          return reply({ detail: "미리보기 만료" }, 409);
        }
        records.personal.push({ id: "external-copy", kind: "issue", title: "외부 추적 이슈",
          body: "외부 이슈 본문", status: "open", visibility: "private", mine: true, legacy: false });
        return reply({ created: 1, skipped: 0 });
      }
      if (resource === "reports") {
        assert.notEqual(spaces.find(space => space.id === id)?.role, "guest");
        const reports = reportLists[id] ??= [];
        if (method === "POST" && !item) {
          assert.deepEqual(body, {});
          const report = { id: "report-1", created_at: "2026-12-17T00:00:00Z" };
          reports.unshift(report);
          return reply({ ...report, total: 2, completed: 1, by_kind: {
            summary: { total: 1, completed: 0 }, issue: { total: 0, completed: 0 },
            goal: { total: 0, completed: 0 }, task: { total: 1, completed: 1 },
          } }, 201);
        }
        if (method === "GET" && !item) return reply(reports);
        assert.equal(item, "report-1");
        assert.equal(relation, "download");
        if (staleReport) return reply({ detail: "권한 변경" }, 409);
        return route.fulfill({ status: 200, headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": 'attachment; filename="workspace-report.docx"',
        }, body: "offline-download-fixture" });
      }
      if (resource === "mcp-tokens") {
        mcpTokens[id] ??= [];
        const list = mcpTokens[id];
        if (method === "GET") return reply(list);
        if (method === "POST") {
          assert.deepEqual(body, { name: "로컬 도구", scope: "write", expires_in_days: 7 });
          const entry = { id: "mcp-1", name: body.name, scope: body.scope, revoked_at: null,
            created_at: "2026-12-17T00:00:00Z", expires_at: "2099-01-01T00:00:00Z" };
          list.push(entry);
          return reply({ ...entry, token: "offline-mock-token" }, 201);
        }
        if (method === "DELETE") {
          assert.equal(item, "mcp-1");
          list[0].revoked_at = "2026-12-17T00:00:00Z";
          return route.fulfill({ status: 204 });
        }
      }
      if (!id && method === "GET") return reply(spaces);
      if (!id && method === "POST") {
        const row = { id: "studio", name: body.name, kind: "organization", role: "owner" };
        spaces.push(row);
        return reply(row, 201);
      }
      if (id === "join" && method === "POST") {
        const row = { id: "partner", name: "협력 조직", kind: "organization", role: "member" };
        spaces.push(row);
        return reply(row);
      }
      if (resource === "search" && method === "GET") {
        const term = url.searchParams.get("q").toLowerCase();
        assert.ok(term && term.length <= 100);
        return reply({
          items: [
            ...records[id],
            ...tasks[id].map((task) => ({ ...task, kind: "task" })),
          ].filter((row) => [row.title, row.body].some((field) => field?.toLowerCase().includes(term))),
          members: id === "studio" ? members.filter((member) => member.name.toLowerCase().includes(term)) : [],
        });
      }
      const notices = () => records[id].flatMap((row) => (row.history?.notifications ?? []).map((notice) => ({
        ...notice, kind: row.kind, record_id: row.id, record_title: row.title,
      })));
      if (resource === "overview" && method === "GET") {
        if (failOverview) return reply({ detail: "Temporary overview failure" }, 503);
        const by_kind = {};
        for (const kind of ["summary", "issue", "goal", "task"]) {
          const items = kind === "task" ? tasks[id] : records[id].filter((row) => row.kind === kind);
          by_kind[kind] = { total: items.length, completed: items.filter((row) =>
            row.done || ["resolved", "achieved"].includes(row.status)).length };
        }
        return reply({
          total: Object.values(by_kind).reduce((a, b) => a + b.total, 0),
          completed: Object.values(by_kind).reduce((a, b) => a + b.completed, 0),
          unread: notices().filter((notice) => !notice.read).length, by_kind,
        });
      }
      if (resource === "inbox" && method === "GET") return reply(notices());
      if (resource === "notification-preferences") {
        if (failPreferences) return reply({ detail: "Membership lost" }, 403);
        const available = { email_available: id === "studio", webhook_available: false };
        if (method === "GET") return reply({
          ...(preferences.get(id) ?? { in_app: true, email: false, webhook: false }), ...available,
        });
        if (method === "PUT") {
          assert.equal(id, "studio");
          assert.deepEqual(body, { in_app: false, email: true, webhook: false });
          if (failPreferenceSave) return reply({ detail: "Temporary failure" }, 503);
          preferences.set(id, body);
          return reply({ ...body, ...available });
        }
      }
      if (resource === "members" && method === "GET") return reply(id === "studio" ? members : []);
      if (resource === "members" && method === "DELETE") {
        members.splice(members.findIndex((member) => member.user_id === item), 1);
        return route.fulfill({ status: 204 });
      }
      if (resource === "members" && relation === "role" && method === "PATCH") {
        assert.equal(id, "studio");
        assert.equal(spaces.find((row) => row.id === id).role, "owner");
        const target = members.find((member) => member.user_id === item);
        assert.ok(target && ["admin", "member"].includes(body.role));
        auditChange("role_changed", target, target.role, body.role);
        target.role = body.role;
        return route.fulfill({ status: 204 });
      }
      if (resource === "ownership" && method === "POST") {
        assert.equal(id, "studio");
        const space = spaces.find((row) => row.id === id);
        assert.equal(space.role, "owner");
        const target = members.find((member) => member.user_id === body.user_id);
        assert.ok(target && ["admin", "member"].includes(target.role));
        auditChange("ownership_transferred", target, target.role, "owner");
        target.role = "owner";
        members.find((member) => member.user_id === "self").role = "member";
        space.role = "member";
        return route.fulfill({ status: 204 });
      }
      if (resource === "audit" && method === "GET") {
        const space = spaces.find((row) => row.id === id);
        assert.ok(space && ["owner", "admin"].includes(space.role), "No audit request from unauthorized roles");
        return reply(audit);
      }
      if (resource === "leave" && method === "POST") {
        const index = spaces.findIndex((row) => row.id === id);
        assert.ok(index >= 0 && spaces[index].role !== "owner" && spaces[index].kind === "organization");
        spaces.splice(index, 1);
        return route.fulfill({ status: 204 });
      }
      if (resource === "invitations" && method === "POST") {
        return reply({ code: "fake-invite", expires_at: "2032-01-01T00:00:00Z" }, 201);
      }
      if (resource === "tasks" && method === "GET") return reply(tasks[id]);
      if (resource === "tasks" && method === "POST") {
        const task = { id: tasks[id].length ? `${id}-task-${tasks[id].length}` : `${id}-task`,
          title: body.title, visibility: body.visibility, mine: true,
          status: body.status ?? "open", priority: body.priority ?? "normal",
          start_date: body.start_date ?? null, due_date: body.due_date ?? null };
        task.done = task.status === "done";
        tasks[id].push(task);
        return reply(task, 201);
      }
      if (resource === "tasks" && method === "PATCH") {
        if (failTaskUpdate) return reply({ detail: "저장 실패" }, 409);
        const task = tasks[id].find(({ id }) => id === item);
        const { done, ...properties } = body;
        Object.assign(task, properties);
        if (done !== undefined) task.status = done ? "done" : "open";
        task.done = task.status === "done";
        return reply(task);
      }
      if (resource === "records" && method === "GET") return reply(
        records[id].filter(record => !receivedHidden || record.id !== "received-goal"));
      if (resource === "hidden-records" && method === "GET") return reply(id === "partner" && receivedHidden
        ? [{ id: "received-goal", kind: "goal", title: "받은 공동 목표" }] : []);
      if (resource === "records" && relation === "hidden" && method === "PATCH") {
        assert.equal(id, "partner");
        assert.equal(item, "received-goal");
        assert.equal(url.searchParams.get("kind"), "goal");
        assert.equal(typeof body.hidden, "boolean");
        receivedHidden = body.hidden;
        return route.fulfill({ status: 204 });
      }
      if (resource === "records" && !item && method === "POST") {
        const record = {
          ...body, id: `${id}-record-${records[id].length}`, mine: true, legacy: false,
          status: { summary: "recorded", issue: "open", goal: "active" }[body.kind],
        };
        records[id].push(record);
        return reply(record, 201);
      }
      if (resource === "records" && !relation && method === "PATCH") {
        if (failCompletion) return reply({ detail: "저장 실패" }, 409);
        const record = records[id].find((record) => record.id === item && record.kind === url.searchParams.get("kind"));
        if (!record) return reply({ detail: "Unexpected record" }, 404);
        record.status = record.kind === "issue" ? (body.done ? "resolved" : "open") : (body.done ? "achieved" : "active");
        if (body.resolution !== undefined) record.resolution = body.resolution;
        return reply(record);
      }
      if (id === "studio" && resource === "records" && relation === "share" && method === "DELETE") {
        assert.equal(item, shared.id);
        assert.equal(url.searchParams.get("kind"), shared.kind);
        const record = records.studio.find(({ id }) => id === item);
        record.visibility = "private";
        record.recipients = [];
        delete record.history.recipient_name;
        return route.fulfill({ status: 204 });
      }
      if (resource === "records" && relation) {
        const record = records[id]?.find((row) => row.id === item && row.kind === url.searchParams.get("kind"));
        if (!record) return reply({ detail: "Unexpected record" }, 404);
        if (relation === "comments" && method === "POST") {
          assert.deepEqual(body, { body: "새 댓글 본문" });
          if (failComment) return reply({ detail: "댓글을 등록하지 못했어요." }, 503);
          record.history.comments.push({ id: "new-comment", author_id: "self", author_name: "나",
            body: body.body, created_at: "2026-12-18T01:00:00Z" });
        } else if (relation === "comments" && method === "DELETE") {
          assert.equal(user, "new-comment");
          record.history.comments = record.history.comments.filter((row) => row.id !== user);
        } else if (relation === "favorite" && method === "PUT") {
          assert.equal(typeof body.favorite, "boolean");
          record.history.favorite = body.favorite;
        } else if (relation === "notifications" && method === "PATCH") {
          assert.equal(parts[6], "read");
          const notification = record.history.notifications.find((row) => row.id === user);
          assert.ok(notification);
          notification.read = true;
        } else if (relation === "recipients" && method === "PUT") {
          assert.equal(user, "peer2");
          record.recipients.push({ user_id: user, name: "다른 동료" });
        } else if (relation === "recipients" && method === "DELETE") {
          assert.equal(user, "peer2");
          record.recipients = record.recipients.filter((recipient) => recipient.user_id !== user);
        } else {
          return reply({ detail: "Unexpected record relation" }, 404);
        }
        return route.fulfill({ status: 204 });
      }
      if (resource === "shared-review" && item === "holds" && method === "GET") return reply(id === "studio"
        ? [{ id: "blocked", kind: "issue", title: "보류된 이슈", reason: "이전 공유 대상의 이력이 남았어요." }] : []);
      if (resource === "shared-review" && method === "GET") return reply(id === "studio"
        ? [...(sharedImported ? [] : [shared]), ...(multiImported ? [] : [multi]), invalid,
          ...(connectedImported ? [] : connected.filter(entry => !entry.private).map(connectedReview)), brokenBundle] : []);
      if (resource === "shared-review" && method === "POST") {
        assert.equal(id, "studio");
        if (relation === connected[0].id) {
          assert.equal(item, connected[0].kind);
          assert.deepEqual(body, { link_ids: linkIds, bundle: connected.map(({ recipients, ...entry }) => ({
            ...entry, recipients: recipients.map(({ recipient_id, share_id, hidden }) =>
              ({ recipient_id, share_id, ...(hidden ? { hidden } : {}) })),
          })) });
          if (linkIds[0] === "connected-link") {
            linkIds = ["changed-connected-link", "private-link"];
            return reply({ detail: "연결 상태가 변경됐어요." }, 409);
          }
          connectedImported = true;
          const added = connected.map(({ recipients, ...entry }) => ({
            ...entry, body: null, date: null, status: "active", visibility: entry.private ? "private" : "user", mine: true, legacy: true,
            recipients: recipients.map(({ recipient_id, recipient_name }) => ({ user_id: recipient_id, name: recipient_name })),
          }));
          records.studio.push(...added);
          return reply(added[0]);
        }
        if (relation === multi.id) {
          assert.equal(item, multi.kind);
          assert.deepEqual(body, { title: multi.title, recipients: multi.recipients.map(({ recipient_id, share_id }) =>
            ({ recipient_id, share_id })) });
          multiImported = true;
          const record = { id: multi.id, kind: multi.kind, title: multi.title,
            body: null, date: null, status: "active", visibility: "user", mine: true, legacy: true,
            recipients: multi.recipients.map(({ recipient_id, recipient_name }) => ({ user_id: recipient_id, name: recipient_name })) };
          records.studio.push(record);
          return reply(record);
        }
        assert.equal(item, shared.kind);
        assert.equal(relation, shared.id);
        assert.deepEqual(body, { title: shared.title, recipient_id: shared.recipient_id, share_id: shared.share_id });
        if (staleShare) {
          staleShare = false;
          return reply({ detail: "공유 대상이 변경됐어요." }, 409);
        }
        sharedImported = true;
        const record = {
          id: shared.id, kind: shared.kind, title: shared.title, body: "공유 본문", status: "open",
          visibility: "user", mine: true, legacy: true, date: null,
          recipients: [{ user_id: shared.recipient_id, name: shared.recipient_name }], history: {
            recipient_name: shared.recipient_name, favorite: true,
            comments: [{ id: "comment", author_id: "peer", author_name: "동료 작성자",
              body: "이전한 댓글 본문", created_at: "2026-12-17T01:00:00Z" }],
            notifications: [{ id: "notice", title: "공유 알림 제목", body: "공유 알림 본문",
              read: false, created_at: "2026-12-17T01:00:00Z" }],
          },
        };
        records.studio.push(record);
        return reply(record);
      }
      if (id === "personal" && resource === "review" && method === "GET") return reply(!showReview ? [] : review.map((entry) =>
        entry.bundle === bundle ? { ...entry, link_ids: [personalEdge] } : entry));
      if (id === "personal" && resource === "review" && method === "POST") {
        const index = review.findIndex((entry) => entry.kind === item && entry.id === relation && !entry.blocked);
        if (index < 0) return reply({ detail: "Unexpected review entry" }, 404);
        const selected = review[index];
        assert.deepEqual(body, selected.bundle ? { bundle, link_ids: [personalEdge] } : {});
        if (selected.bundle && staleBundle) {
          staleBundle = false;
          personalEdge = replacedEdge;
          return reply({ detail: "연결 기록이 변경됐어요." }, 409);
        }
        const targets = selected.bundle ?? [selected];
        const imported = targets.map(({ id, kind, title }) => ({
          id, kind, title, body: "기존 본문", date: null,
          status: { summary: "recorded", issue: "open", goal: "active" }[kind],
          visibility: "private", mine: true, legacy: true,
          links: selected.bundle ? bundle.filter((item) => item.id !== id) : [],
        }));
        for (const { id, kind } of targets) review.splice(review.findIndex((row) => row.kind === kind && row.id === id), 1);
        records.personal.push(...imported);
        return reply(imported.find((row) => row.id === relation));
      }
      if (resource === "teams" || resource === "projects") {
        if (resource === "teams" && id === "studio" && failTeams && method === "GET") return reply({ detail: "Temporary" }, 502);
        const list = groups[id][resource];
        if (!list) return reply({ detail: "Unexpected test route" }, 404);
        if (method === "GET") return reply(list);
        if (method === "POST") {
          const group = { id: resource + "-" + list.length, name: body.name, user_ids: resource === "projects" ? ["self"] : [], status:"active" };
          list.push(group);
          return reply(group, 201);
        }
        if (method === "PATCH" && resource === "projects") return reply(Object.assign(list.find(row => row.id === item), body));
        if (method === "PUT" && relation === "members") {
          list.find(({ id }) => id === item).user_ids.push(user);
          return route.fulfill({ status: 204 });
        }
      }
      return reply({ detail: "Unexpected test route" }, 404);
    });

    const button = (name) => page.getByRole("button", { name, exact: true });
    const dialog = (name) => page.getByRole("dialog", { name, exact: true });
    async function layoutState() {
      return page.evaluate(() => ({
        url: location.href, scrollY, height: document.documentElement.scrollHeight,
      }));
    }
    async function modalScreenshots(name, modal) {
      const initial = page.viewportSize();
      try {
        for (const width of [360, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await modal.waitFor();
          // Radix repositions the floating panel asynchronously after resize.
          await page.waitForFunction(el => {
            const rect = el.getBoundingClientRect();
            return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
          }, await modal.elementHandle());
          const box = await modal.boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0 &&
            box.y + box.height <= 900, name + " modal out of view at " + width);
          if (process.env.SCREENSHOT_DIR) await page.screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, name + "-" + width + ".png"),
            animations: "disabled",
          });
        }
      } finally {
        await page.setViewportSize(initial);
      }
    }
    const section = (name) => page.getByRole("region", { name, exact: true });
    const label = (name) => page.getByLabel(name, { exact: true });
    await page.goto(origin + "/workspaces");
    await button("공간 전환: 나의 공간").waitFor();
    await page.getByRole("heading", { name: "업무 홈", exact: true }).waitFor();
    const menu = page.getByRole("navigation", { name: "현재 공간 메뉴" });
    const openView = async name => {
      const link = menu.getByRole("link", { name, exact: true });
      await link.click();
      await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
      assert.equal(await link.getAttribute("aria-current"), "page");
    };
    const openFullWork = async () => {
      const full = page.getByRole("tab", { name: "전체 업무", exact: true, selected: false });
      await full.click();
      await page.getByRole("tab", { name: "전체 업무", exact: true, selected: true }).waitFor();
    };
    assert.equal(await page.getByText("기존 업무", {exact:true}).count(), 0);
    for (const name of ["할 일", "업무일지", "캘린더", "이슈", "목표", "프로젝트", "보고서", "알림", "설정"]) {
      await menu.getByRole("link", {name, exact:true}).waitFor();
    }
    assert.equal(await menu.getByText("형상관리").count(), 0);
    await openView("캘린더");
    await section("할 일 캘린더").waitFor();
    assert.equal(await page.getByRole("radiogroup", {name:"할 일 보기"}).count(),0);
    await page.evaluate(() => document.fonts.ready);
    const calendarWidth = await section("할 일 캘린더").evaluate(el => el.querySelector("table").getBoundingClientRect().width / el.clientWidth);
    assert.ok(calendarWidth > .98 && calendarWidth <= 1.01, "desktop calendar should use the full schedule width");
    await captureShell("unified-calendar");
    const calendarSources = page.getByRole("navigation", { name:"캘린더 범위" });
    await calendarSources.getByRole("link", {name:"업무일지",exact:true}).click();
    const journalCalendar = section("업무일지 캘린더");
    await journalCalendar.waitFor();
    for (const period of ["주","일","월"]) await journalCalendar.getByRole("radio",{name:period,exact:true}).click();
    await journalCalendar.getByRole("button",{name:"이 날짜에 업무일지 작성"}).click();
    await dialog("업무일지 작성").waitFor();
    assert.equal(await label("기록 유형").count(),0);
    await label("기록 제목").fill("공간 일지 검증");
    await button("기록 추가").click();
    await journalCalendar.getByRole("link",{name:"공간 일지 검증"}).waitFor();
    assert.equal(records.personal[0].kind,"summary");
    assert.match(records.personal[0].date,/^\d{4}-\d{2}-\d{2}$/);
    const journalViews = journalCalendar.getByRole("radiogroup", { name: "보기 단위" });
    await journalCalendar.getByRole("grid").getByText("공간 일지 검증", { exact:true }).waitFor();
    await journalViews.getByRole("radio", { name: "목록", exact:true }).click();
    await journalCalendar.getByRole("list", { name: "기간별 일정" }).getByText("공간 일지 검증").waitFor();
    await journalViews.getByRole("radio", { name: "월", exact:true }).click();
    await captureShell("unified-journal-calendar");
    await page.setViewportSize({width:360,height:800});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await captureShell("unified-journal-calendar");
    await page.setViewportSize({width:1440,height:900});
    await calendarSources.getByRole("link", {name:"할 일 일정",exact:true}).click();
    await section("할 일 캘린더").waitFor();
    await openView("업무일지");
    await section("업무일지 목록").getByRole("link",{name:"공간 일지 검증"}).waitFor();
    records.personal.splice(0,1);
    await page.goBack();
    await section("할 일 캘린더").waitFor();
    for (const name of ["이슈","목표","업무일지"]) {
      await openView(name);
      await button(name+" 작성").click();
      await dialog(name+" 작성").waitFor();
      assert.equal(await label("기록 유형").count(),0);
      await page.keyboard.press("Escape");
    }
    await dialog("업무일지 작성").waitFor({state:"detached"});
    await page.getByRole("heading", {level:1, name:"업무일지"}).focus();
    await captureShell("unified-journal");
    await page.setViewportSize({width:360,height:780});
    await captureShell("unified-journal");
    await page.setViewportSize({width:1440,height:900});
    await openView("할 일");
    await page.getByRole("radiogroup", {name:"할 일 보기"}).waitFor();
    await button("업무 홈").click();
    assert.equal(await page.getByRole("link", { name: "내 계정", exact: true }).getAttribute("href"), "/workspaces?space=personal&view=settings&section=account");
    assert.equal(await page.getByRole("link", { name: "설치 관리", exact: true }).count(), 0);
    await button("로그아웃").waitFor();
    assert.equal(await page.getByRole("link", { name: "기록 보관함" }).count(), 0);
    assert.equal(await button("조직 만들기 및 참여").count(), 0);
    assert.equal(await section("팀").count(), 0);
    const sharedReview = section("공유 기록 가져오기");
    assert.equal(await sharedReview.count(), 0);

    assert.ok(!(await label("프로젝트 이름").isVisible()));
    await openView("프로젝트");
    await button("프로젝트 만들기").click();
    await label("프로젝트 이름").fill("개인 프로젝트");
    await dialog("프로젝트 만들기").getByRole("button", { name: "만들기", exact: true }).click();
    await page.getByRole("heading", { name: "개인 프로젝트", exact: true }).waitFor();
    await page.getByRole("link", { name:"개인 프로젝트", exact:true }).click();
    const projectNav = page.getByRole("navigation", { name:"프로젝트 메뉴" });
    await projectNav.getByRole("link", {name:"개요"}).waitFor();
    assert.equal(await projectNav.getByRole("link").count(), 7);
    await projectNav.getByRole("link", {name:"설정"}).click();
    await label("설명").fill("분류만 변경하고 공개 범위는 유지");
    await chooseOption(label("프로젝트 상태"), "planned");
    await button("설정 저장").click();
    await page.getByText("프로젝트 설정을 저장했어요.").waitFor();
    assert.equal(groups.personal.projects[0].status, "planned");
    assert.equal(await page.getByText("프로젝트 구성원").count(), 0);
    await projectNav.getByRole("link", {name:"개요"}).click();
    await page.getByText("분류만 변경하고 공개 범위는 유지").waitFor();
    await projectNav.getByRole("link", {name:"업무일지"}).click();
    await button("업무일지 작성").first().waitFor();
    assert.equal(await page.getByText("공간 일지 검증", {exact:true}).count(), 0);
    await projectNav.getByRole("link", {name:"할 일", exact:true}).click();
    await button("할 일 작성").first().click();
    await dialog("할 일 작성").getByRole("combobox", {name:"프로젝트 분류"}).filter({hasText:"개인 프로젝트"}).waitFor();
    await page.keyboard.press("Escape");
    await dialog("할 일 작성").waitFor({state:"hidden"});
    await openView("설정");
    const settingsMenu = page.getByRole("navigation", { name:"설정 메뉴" });
    await settingsMenu.getByRole("link", {name:"내 계정 관리"}).click();
    await page.getByRole("heading", { name:"로그인 및 보안" }).waitFor();
    assert.equal(await page.getByRole("main").count(), 1);
    assert.equal(new URL(page.url()).searchParams.get("space"), "personal");
    await settingsMenu.getByRole("link", {name:"연동 가이드"}).click();
    await page.getByRole("group", {name:"연동 방법"}).waitFor();
    assert.equal(new URL(page.url()).pathname, "/workspaces");
    await page.goBack();
    await page.getByRole("heading", { name:"로그인 및 보안" }).waitFor();
    await settingsMenu.getByRole("link", {name:"공간 설정"}).click();
    const tokenPanel = section("공간 MCP 토큰");
    await tokenPanel.waitFor();
    const personalReview = section("개인 기록 가져오기");
    const emptyReview = personalReview.locator('[data-slot="empty"]');
    await emptyReview.getByText("가져올 기록이 없어요.").waitFor();
    await tokenPanel.locator('[data-slot="empty"]').getByText("이 공간에서 발급한 토큰이 없어요.").waitFor();
    assert.equal(await button("검토 목록 열기").count(), 0);
    assert.equal(await dialog("공간 MCP 토큰").count(), 0);
    assert.equal(await personalReview.getByText(/함께 옮길 수 있는|보고서에는 사본/).count(), 0);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({width, height:900});
      for (const panel of [personalReview, tokenPanel]) {
        const box = await panel.evaluate(el => {
          const viewport = el.querySelector('[data-slot="scroll-area-viewport"]');
          const empty = el.querySelector('[data-slot="empty"]');
          const first = empty.firstElementChild.getBoundingClientRect();
          const last = empty.lastElementChild.getBoundingClientRect();
          const bounds = viewport.getBoundingClientRect();
          return [el.scrollWidth - el.clientWidth, Math.abs(first.top + last.bottom - bounds.top - bounds.bottom) / 2];
        });
        assert.ok(box[0] <= 1 && box[1] < 5, "settings empty " + width + ": " + box);
      }
    }
    const issueToken = tokenPanel.getByRole("button", { name:"새 토큰 발급" });
    await issueToken.click();
    assert.equal(await dialog("공간 MCP 토큰").count(), 0);
    await tokenPanel.getByRole("button", {name:"취소"}).click();
    await issueToken.and(page.locator(":focus")).click();
    await label("토큰 이름").and(page.locator(":focus")).fill("로컬 도구");
    await page.getByRole("radio", { name: "읽기 및 쓰기", exact: true }).check();
    await label("만료까지 일수 (1~90일)").fill("7");
    await button("토큰 발급").click();
    await label("발급된 토큰").waitFor();
    assert.equal(await label("발급된 토큰").inputValue(), "offline-mock-token");
    assert.deepEqual(await page.evaluate(() => Object.values(localStorage)), ["test-only"]);
    await label("발급된 토큰").and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await label("발급된 토큰").waitFor({ state: "detached" });
    await issueToken.and(page.locator(":focus")).waitFor();
    await tokenPanel.getByText("로컬 도구", { exact: true }).waitFor();
    assert.equal(await label("발급된 토큰").count(), 0);
    await button("폐기 검토").click();
    const revokeStep = tokenPanel.getByRole("group", {name: "토큰 폐기 확인"});
    await revokeStep.getByRole("button", {name: "취소"}).and(page.locator(":focus")).click();
    await button("폐기 검토").and(page.locator(":focus")).click();
    await button("토큰 폐기").click();
    await tokenPanel.getByText("토큰을 폐기했어요.", { exact: true }).waitFor();
    await tokenPanel.getByText(/폐기됨/).waitFor();
    await issueToken.and(page.locator(":focus")).waitFor();
    const reviewReads = () => calls.filter(({path}) => path.endsWith("/review")).length;
    const beforeHome = reviewReads();
    assert.ok(beforeHome > 0);
    await button("업무 홈").click();
    await openFullWork();
    assert.equal(await label("기록 제목").count(), 0);
    await button("첫 할 일 작성").waitFor();
    const firstRecord = button("첫 기록 작성");
    await firstRecord.scrollIntoViewIfNeeded();
    const beforeRecord = await layoutState();
    await firstRecord.click();
    const recordDialog = dialog("기록 작성");
    await recordDialog.getByLabel("기록 제목").and(page.locator(":focus")).waitFor();
    assert.deepEqual(await layoutState(), beforeRecord, "record composer moved or expanded the page");
    await recordDialog.getByLabel("기록 제목").fill("이 공간에서만 유지할 초안");
    await page.keyboard.press("Control+k");
    assert.equal(await dialog("공간 검색").count(), 0, "search opened over a composer");
    await modalScreenshots("record-dialog", recordDialog);
    assert.ok(await recordDialog.evaluate(el => {
      const input = getComputedStyle(el.querySelector('[data-slot="input"]'));
      const textarea = getComputedStyle(el.querySelector('[data-slot="textarea"]'));
      return input.fontSize === textarea.fontSize && input.borderRadius === textarea.borderRadius;
    }), "record form fields should share typography and radius");
    await page.keyboard.press("Escape");
    await recordDialog.waitFor({ state: "hidden" });
    await firstRecord.and(page.locator(":focus")).waitFor();
    await button("할 일 작성").click();
    await dialog("할 일 작성").waitFor();
    await label("할 일 제목").and(page.locator(":focus")).waitFor();
    await label("할 일 제목").fill("나만 보는 업무");
    await modalScreenshots("task-dialog", dialog("할 일 작성"));
    await chooseOption(label("할 일 상태"), "in_progress");
    await chooseOption(label("우선순위"), "high");
    await chooseDate(label("시작일"), "2031-03-10");
    await label("시작일").click();
    const picker = dialog("시작일 달력");
    await picker.getByRole("grid").waitFor();
    await modalScreenshots("date-picker", picker);
    await picker.getByRole("textbox").fill("2031-02-29");
    await picker.getByRole("textbox").press("Enter");
    await picker.getByRole("alert").waitFor();
    await page.keyboard.press("Escape");
    await picker.waitFor({ state: "hidden" });
    await label("시작일").and(page.locator(":focus")).waitFor();
    assert.equal(await label("시작일").getAttribute("value"), "2031-03-10");
    await label("시작일").click();
    await picker.getByRole("grid").locator("button:focus").waitFor();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await picker.waitFor({ state: "hidden" });
    assert.equal(await label("시작일").getAttribute("value"), "2031-03-11");
    await chooseDate(label("시작일"), "2031-03-10");
    await chooseDate(label("마감일"), "2031-03-13");
    await button("할 일 추가").click();
    await dialog("할 일 작성").waitFor({ state: "hidden" });
    await page.getByText("나만 보는 업무", { exact: true }).waitFor();
    const taskArea = section("할 일");
    const taskChooser = taskArea.getByRole("radiogroup", { name: "할 일 보기" });
    const taskView = (name) => taskChooser.getByRole("radio", {name, exact:true});
    const viewButtons = taskChooser.getByRole("radio");
    assert.equal(await viewButtons.count(), 6);
    const filters = taskArea.getByRole("group", { name: "할 일 검색과 필터" });
    await filters.getByLabel("할 일 검색", { exact: true }).waitFor();
    const statusFilter = filters.getByLabel("상태 필터", { exact: true });
    const priorityFilter = filters.getByLabel("우선순위 필터", { exact: true });
    const filterToggle = filters.getByRole("button", { name: "필터", exact: true });
    async function setStatus(value) {
      if (!await statusFilter.isVisible()) await filterToggle.click();
      await chooseOption(statusFilter, value, value === "pending" ? { expectedLabel: "미완료만" } : undefined);
      await page.getByRole("listbox").waitFor({state:"hidden"});
    }
    assert.equal(await filters.getByRole("button", { name: "미완료만", exact: true }).count(), 0);
    assert.ok(await taskArea.evaluate(el => getComputedStyle(el).borderLeftWidth === "0px"), "task area should use the canvas, not a nested panel");
    const taskLink = taskArea.getByRole("link", { name: "나만 보는 업무", exact: true });
    const taskHref = await taskLink.getAttribute("href");
    const taskCalls = () => calls.filter(({ path }) => path.includes("/personal/tasks"));
    const createdTask = taskCalls().find(({ method }) => method === "POST").body;
    assert.deepEqual([createdTask.status, createdTask.priority, createdTask.start_date, createdTask.due_date],
      ["in_progress", "high", "2031-03-10", "2031-03-13"]);
    await taskArea.getByText("우선순위 높음", { exact: true }).waitFor();
    const beforeSwitch = taskCalls().length;
    await taskView("칸반").click();
    await section("진행 중 1건").getByRole("link").waitFor();
    assert.equal(await taskLink.getAttribute("href"), taskHref);
    assert.equal(taskCalls().length, beforeSwitch);
    await setStatus("pending");
    await section("진행 중 1건").getByRole("link").waitFor();
    await setStatus("all");
    await button("나만 보는 업무 완료").press("Enter");
    await section("완료 1건").getByRole("link").waitFor();
    await button("나만 보는 업무 다시 열기").and(page.locator(":focus")).waitFor();
    await setStatus("pending");
    await taskArea.getByText("미완료 할 일이 없어요.").waitFor();
    await taskArea.getByText("1건 중 0건", { exact: true }).waitFor();
    assert.equal(await taskLink.count(), 0);
    await taskView("목록").click();
    await setStatus("all");
    const taskBox = taskArea.getByRole("checkbox", { name: "나만 보는 업무" });
    assert.ok(await taskBox.isChecked());
    await taskBox.press("Space");
    await taskBox.and(page.getByRole("checkbox", { checked: false, disabled: false })).waitFor();
    await taskView("칸반").click();
    await section("미시작 1건").getByRole("link").waitFor();
    const quickUpdates = taskCalls().filter(({ method }) => method === "PATCH");
    assert.deepEqual(quickUpdates.map(({ path, body }) =>
      [path, body.status ?? (body.done === true ? "done" : body.done === false ? "open" : null)]),
      ["done", "open"].map(status => ["/api/workspaces/personal/tasks/personal-task", status]));
    failTaskUpdate = true;
    await button("나만 보는 업무 완료").click();
    await taskArea.getByRole("alert").waitFor();
    assert.equal(await section("미시작 1건").getByRole("link").getAttribute("href"), taskHref);
    failTaskUpdate = false;
    const editTask = button("나만 보는 업무 속성 수정");
    const editDialog = dialog("할 일 속성 수정");
    await editTask.focus();
    await editTask.press("Enter");
    await editDialog.getByText("나만 보는 업무", { exact: true }).waitFor();
    await label("할 일 상태").and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Control+k");
    assert.equal(await dialog("공간 검색").count(), 0);
    await modalScreenshots("task-edit", editDialog);
    await page.keyboard.press("Escape");
    await editTask.and(page.locator(":focus")).waitFor();
    // The first open dismissed the previous quick-update failure alert.
    const beforeEdit = await layoutState();
    await editTask.press("Enter");
    await editDialog.waitFor();
    assert.deepEqual(await layoutState(), beforeEdit);
    assert.equal(await selectedValue(label("우선순위")), "high");
    assert.equal(await label("시작일").getAttribute("value"), "2031-03-10");
    assert.equal(await label("마감일").getAttribute("value"), "2031-03-13");
    await chooseOption(label("할 일 상태"), "in_progress");
    await chooseOption(label("우선순위"), "low");
    await chooseDate(label("마감일"), "2031-03-09");
    const beforeInvalid = taskCalls().filter(({ method }) => method === "PATCH").length;
    const saveTask = button("변경 저장");
    if (await saveTask.isEnabled()) await saveTask.click();
    assert.ok(await saveTask.isVisible());
    assert.equal(taskCalls().filter(({ method }) => method === "PATCH").length, beforeInvalid);
    await chooseDate(label("마감일"), "");
    failTaskUpdate = true;
    await saveTask.click();
    await editDialog.getByRole("alert").waitFor();
    assert.equal(await selectedValue(label("우선순위")), "low");
    failTaskUpdate = false;
    await saveTask.click();
    await editDialog.waitFor({ state: "hidden" });
    await editTask.and(page.locator(":focus")).waitFor();
    await section("진행 중 1건").getByRole("link").waitFor();
    assert.equal(await taskLink.getAttribute("href"), taskHref);
    assert.equal(taskCalls().filter(({ method }) => method === "PATCH").length, beforeInvalid + 2);
    const editBody = taskCalls().filter(({ method }) => method === "PATCH").at(-1).body;
    assert.deepEqual([editBody.status, editBody.priority, editBody.due_date], ["in_progress", "low", null]);
    await taskView("목록").click();
    await taskArea.getByText("우선순위 낮음", { exact: true }).waitFor();
    assert.ok(!(await taskBox.isChecked()));
    await editTask.click();
    assert.equal(await label("마감일").getAttribute("value"), "");
    await editDialog.getByRole("button", { name: "취소", exact: true }).click();
    await editTask.and(page.locator(":focus")).waitFor();
    await taskView("칸반").click();
    const feed = section("업무 기록 · 이슈 · 목표");
    const reviewPanel = section("개인 기록 가져오기");
    const stats = section("이 공간의 업무 현황");
    await button("기록 작성").click();
    assert.equal(await label("기록 제목").inputValue(), "이 공간에서만 유지할 초안");
    await chooseOption(label("기록 유형"), "issue");
    await label("기록 제목").fill("개인 이슈");
    await label("내용 (선택)").fill("테스트 본문");
    await button("기록 추가").click();
    await feed.getByRole("heading", { name: "개인 이슈", exact: true }).waitFor();
    assert.equal(await stats.getByText("이슈", { exact: true }).locator("..").locator("dd").textContent(), "1");
    assert.ok(calls.some(({ path, method, body }) =>
      path === "/api/workspaces/personal/records" && method === "POST" &&
      body.kind === "issue" && body.visibility === "private" && body.target_id === null));
    const recordSearch = feed.getByRole("searchbox", { name: "기록 검색" });
    await recordSearch.fill(" 테스트 본문 ");
    await feed.getByRole("link", { name: "개인 이슈", exact: true }).waitFor();
    await recordSearch.fill("개인 이슈".normalize("NFD"));
    await feed.getByRole("link", { name: "개인 이슈", exact: true }).waitFor();
    await feed.getByRole("radio", { name: "목표", exact: true }).click();
    await feed.getByText("조건에 맞는 기록이 없어요.").waitFor();
    await feed.getByRole("button", { name: "모든 기록 보기" }).click();
    assert.equal(await recordSearch.inputValue(), "");
    await recordSearch.fill("검색 결과가 없는 제목");
    await feed.getByText("조건에 맞는 기록이 없어요.").waitFor();
    await feed.getByRole("button", { name: "모든 기록 보기" }).click();
    await feed.getByRole("link", { name: "개인 이슈", exact: true }).waitFor();
    const feedSize = page.viewportSize();
    for (const width of [360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await feed.evaluate(el => el.scrollWidth <= el.clientWidth), "record card overflow " + width);
      const filtersBox = await feed.getByRole("radiogroup", { name: "기록 유형으로 보기" }).boundingBox();
      const searchBox = await recordSearch.boundingBox();
      if (width >= 1024) {
        const centerY = box => box.y + box.height / 2;
        assert.ok(Math.abs(centerY(filtersBox) - centerY(searchBox)) < 1, "misaligned search at " + width);
      }
      if (width === 360) {
        assert.ok(searchBox.y >= filtersBox.y + filtersBox.height);
        const rows = await feed.getByRole("radiogroup", { name: "기록 유형으로 보기" }).getByRole("radio")
          .evaluateAll(elements => elements.map(el => el.offsetTop));
        assert.equal(new Set(rows).size, 2);
        assert.equal(rows.filter(top => top === rows[0]).length, 3);
      }
      if (process.env.SCREENSHOT_DIR) {
        await feed.evaluate(el => el.scrollIntoView({ block: "center" }));
        await feed.screenshot({ animations: "disabled", path: path.join(process.env.SCREENSHOT_DIR, "record-card-" + width + ".png") });
      }
    }
    await page.setViewportSize(feedSize);
    const resolveIssue = button("개인 이슈 해결");
    await resolveIssue.click();
    const resolveDialog = dialog("이슈 해결");
    await resolveDialog.getByLabel("해결 내용 (선택)").and(page.locator(":focus")).waitFor();
    await modalScreenshots("issue-resolution", resolveDialog);
    await page.keyboard.press("Escape");
    await resolveIssue.and(page.locator(":focus")).waitFor();
    await resolveIssue.click();
    await button("해결 확인").click();
    await button("개인 이슈 다시 열기").waitFor();
    await button("개인 이슈 다시 열기").click();
    await button("개인 이슈 해결").waitFor();
    const feedFilter = name => feed.getByRole("radio", { name, exact:true });
    await feedFilter("즐겨찾기만").click();
    await feedFilter("즐겨찾기만").click();
    assert.equal(await feedFilter("즐겨찾기만").getAttribute("aria-checked"), "true");
    await feed.getByText("조건에 맞는 기록이 없어요.").waitFor();
    await page.getByRole("tab", { name:"요약", exact:true }).click();
    await openFullWork();
    await feedFilter("즐겨찾기만").waitFor();
    assert.equal(await feedFilter("즐겨찾기만").getAttribute("aria-checked"), "true", "home tabs keep the feed filter");
    await feedFilter("내 기록").click();
    await feed.getByRole("link", { name: "개인 이슈", exact: true }).waitFor();
    await feedFilter("전체").click();
    await setStatus("pending");
    await page.getByRole("link", { name: "나만 보는 업무", exact: true }).waitFor();
    await setStatus("all");
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "home overflow " + width);
      if (process.env.SCREENSHOT_DIR) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, "home-" + width + ".png") });
      }
    }
    await page.keyboard.press("Control+k");
    await label("검색어").and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await button("공간 검색 열기").and(page.locator(":focus")).waitFor();
    assert.ok(!calls.some(({ path }) => ["/overview", "/search", "/inbox", "/notification-preferences"].some((suffix) => path.endsWith(suffix))));
    const searchTrigger = button("공간 검색 열기");
    await searchTrigger.scrollIntoViewIfNeeded();
    const beforeSearch = await layoutState();
    await searchTrigger.click();
    const searchDialog = dialog("공간 검색");
    await searchDialog.getByLabel("검색어").and(page.locator(":focus")).waitFor();
    assert.deepEqual(await layoutState(), beforeSearch, "space search moved or expanded the page");
    await modalScreenshots("space-search-dialog", searchDialog);
    const searchInput = searchDialog.getByRole("combobox", { name: "검색어" });
    const results = searchDialog.getByRole("listbox", { name: "업무 검색 결과" });
    await searchInput.fill("테스트 본문");
    const issueOption = results.getByRole("option", { name: "이슈 · 개인 이슈" });
    await issueOption.waitFor();
    await modalScreenshots("space-search-results", searchDialog);
    await searchInput.press("ArrowDown");
    await results.getByRole("option", { selected: true }).waitFor();
    await searchInput.press("Enter");
    await page.waitForURL(origin + "/workspaces?space=personal&kind=issue&id=personal-record-0");
    await searchDialog.waitFor({ state: "hidden" });
    await dialog("이슈 상세").waitFor();
    await feed.getByRole("heading", { name: "개인 이슈", exact: true }).waitFor();
    assert.equal(await recordSearch.count(), 0);
    await feed.getByText("테스트 본문", { exact: true }).waitFor();
    await page.goBack();
    await searchTrigger.waitFor();
    failOverview = true;
    await button("업무 통계 열기").click();
    const overview = dialog("업무 통계");
    await overview.getByRole("alert").waitFor();
    await button("업무 통계 닫기").click();
    failOverview = false;
    await button("업무 통계 열기").click();
    await overview.getByText("전체 2건 · 완료 0건 · 읽지 않은 알림 0건").waitFor();
    await button("업무 통계 닫기").click();
    await overview.waitFor({ state: "hidden" });

    assert.equal(reviewReads(), beforeHome, "review is only queried in settings");
    showReview = true;
    assert.equal(await reviewPanel.count(), 0);
    await openView("설정");
    await reviewPanel.getByText("Git과 연결된 기록이에요.").waitFor();
    await reviewPanel.getByText("현재 작성자와 공유 대상 외의 사용자 이력이 남아 있어요.").waitFor();
    assert.equal(await button("연결된 이슈 이전 검토").count(), 0);
    for (const { title } of invalidBundle) {
      assert.equal(await button(title + " 이전 검토").count(), 0);
      await reviewPanel.getByRole("listitem").filter({ hasText: title })
        .getByText("관련 데이터가 있어 지금은 옮길 수 없어요.").waitFor();
    }
    await button("이전할 기록 이전 검토").click();
    await button("이전 취소").and(page.locator(":focus")).waitFor();
    await button("이전 취소").click();
    await button("이전할 기록 이전 검토").and(page.locator(":focus")).waitFor();
    await button("이전할 기록 이전 검토").click();
    await button("나만 보기로 이전").click();
    await reviewPanel.getByText("이전할 기록", { exact: true }).waitFor({ state: "detached" });
    await button("업무 홈").click();
    await openFullWork();
    await feed.getByRole("heading", { name: "이전할 기록", exact: true }).waitFor();
    assert.equal(await stats.getByText("업무 기록", { exact: true }).locator("..").locator("dd").textContent(), "1");
    await feedFilter("이슈").click();
    assert.equal(await feed.getByRole("heading", { name: "이전할 기록", exact: true }).count(), 0);
    await openView("설정");
    await button("묶음의 이슈 이전 검토").click();
    const preview = dialog("묶음의 이슈 이전 확인").getByRole("list", { name: "함께 이전할 기록" });
    assert.deepEqual(await preview.getByRole("listitem").allTextContents(), ["이슈: 묶음의 이슈", "목표: 묶음의 목표"]);
    await button("묶음 이전").click();
    await dialog("묶음의 이슈 이전 확인").getByRole("alert").getByText("연결 기록이 변경됐어요.").waitFor();
    assert.equal(await button("묶음 이전").count(), 0);
    await button("검토 목록 새로고침").click();
    await button("묶음의 목표 이전 검토").click();
    await button("묶음 이전").click();
    await button("묶음의 목표 이전 검토").waitFor({ state: "detached" });
    await button("묶음의 이슈 이전 검토").waitFor({ state: "detached" });
    await button("업무 홈").click();
    await openFullWork();
    await feed.getByRole("heading", { name: "묶음의 이슈", exact: true }).waitFor();
    await feed.getByRole("list", { name: "연결된 기록" }).getByText("목표: 묶음의 목표", { exact: true }).waitFor();
    assert.equal(await stats.getByText("목표", { exact: true }).locator("..").locator("dd").textContent(), "1");

    failTeams = true;
    assert.ok(!(await label("새 조직 이름").isVisible()));
    await page.getByRole("button", { name: /^공간 전환:/ }).click();
    await button("조직 만들기 및 참여").click();
    await dialog("조직 만들기 및 참여").getByLabel("새 조직 이름").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^공간 전환:/ }).and(page.locator(":focus")).waitFor();
    await page.getByRole("button", { name: /^공간 전환:/ }).click();
    await button("조직 만들기 및 참여").click();
    await label("새 조직 이름").fill("스튜디오");
    tasks.studio.push({ id: "peer-task", title: "동료 할 일", done: true, status: "done", priority: "normal",
      start_date: null, due_date: null, mine: false, visibility: "organization" });
    await button("조직 만들기").click();
    await button("스튜디오").waitFor();
    await label("새 조직 이름").waitFor({ state: "hidden" });
    await page.waitForURL(origin + "/workspaces?space=studio");
    assert.equal(await button("스튜디오").getAttribute("aria-pressed"), "true");
    await openFullWork();
    await taskChooser.getByRole("radio", { name: "목록", checked: true }).waitFor();
    assert.ok(await taskArea.getByRole("checkbox", { name: "동료 할 일" }).isDisabled());
    await taskView("칸반").click();
    assert.ok(await button("동료 할 일 다시 열기").isDisabled());
    assert.equal(await button("동료 할 일 속성 수정").count(), 0);
    await taskView("목록").click();
    tasks.studio.pop();
    assert.equal(await page.getByText("나만 보는 업무", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("heading", { name: "개인 프로젝트", exact: true }).count(), 0);
    await feed.getByText("이 공간에 표시할 기록이 없어요.").waitFor();
    assert.equal(await menu.getByRole("link", {name:"업무일지",exact:true}).getAttribute("href"),
      "/workspaces?space=studio&view=journal");
    assert.equal(await reviewPanel.count(), 0);
    assert.equal(await feed.getByRole("heading", { name: "개인 이슈", exact: true }).count(), 0);
    await button("공간 검색 열기").click();
    assert.equal(await label("검색어").inputValue(), "");
    assert.equal(await results.getByRole("option").count(), 0);
    await label("검색어").fill("동료");
    await page.getByRole("list", { name: "구성원 검색 결과" }).getByText("동료 · 구성원", { exact: true }).waitFor();
    await dialog("공간 검색").getByText("일치하는 업무가 없어요.").waitFor();
    await button("공간 검색 닫기").click();
    assert.equal(await page.getByRole("link", { name: "설치 관리", exact: true }).count(), 0);
    assert.ok(!(await label("초대할 계정의 아이디").isVisible()));
    await button("조직 관리").click();
    await page.waitForURL(origin + "/workspaces?space=studio&view=manage");
    await section("팀").getByRole("alert").waitFor();
    await button("구성원 초대").click();
    await label("초대할 계정의 아이디").fill("colleague");
    await button("초대 코드 발급").click();
    await label("발급된 초대 코드").waitFor();
    assert.equal(await label("발급된 초대 코드").inputValue(), "fake-invite");
    await button("코드 숨기기").click();
    await button("구성원 초대").and(page.locator(":focus")).waitFor();

    failTeams = false;
    await section("팀").getByRole("button", { name: "다시 시도" }).click();
    await button("팀 만들기").click();
    await label("팀 이름").fill("디자인팀");
    await dialog("팀 만들기").getByRole("button", { name: "만들기", exact: true }).click();
    await button("디자인팀 구성원 추가").click();
    await chooseOption(label("디자인팀에 추가할 구성원"), "peer");
    await dialog("구성원 추가").getByRole("button", { name: "추가", exact: true }).click();
    await section("팀").getByText("참여자: 동료", { exact: true }).waitFor();
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.SCREENSHOT_DIR, "organization-management-" + width + ".png"), animations: "disabled",
      });
    }


    await openView("설정");
    await button("기존 공동 이슈 이전 검토").click();
    const shareConfirm = dialog("기존 공동 이슈 이전 확인");
    await shareConfirm.getByText("스튜디오 조직으로 옮길까요? 기존 공유 대상 1명만", { exact: false }).waitFor();
    await shareConfirm.getByText("peer", { exact: true }).waitFor();
    await button("이전 취소").and(page.locator(":focus")).waitFor();
    await button("지정 사용자 유지하고 이전").click();
    await shareConfirm.getByRole("alert").getByText("공유 대상이 변경됐어요.").waitFor();
    assert.equal(await button("지정 사용자 유지하고 이전").count(), 0);
    await button("검토 목록 새로고침").click();
    await button("기존 공동 이슈 이전 검토").click();
    await button("지정 사용자 유지하고 이전").click();
    await sharedReview.getByText(/선택한 조직으로 옮겼어요/).waitFor();
    await button("업무 홈").click();
    await openFullWork();
    const sharedRecord = feed.getByRole("heading", { name: "기존 공동 이슈", exact: true }).locator("..");
    await sharedRecord.getByText("지정 사용자: 동료", { exact: true }).waitFor();
    const sharedButton = (name) => sharedRecord.getByRole("button", { name, exact: true });
    assert.equal(await sharedButton("즐겨찾기 해제").getAttribute("aria-pressed"), "true");
    const comments = dialog("댓글");
    const commentButton = sharedButton("댓글 1개");
    const draft = comments.getByLabel("댓글 내용", { exact: true });
    await commentButton.click();
    await draft.and(page.locator(":focus")).waitFor();
    await comments.getByText("동료 작성자", { exact: true }).waitFor();
    await comments.getByText("이전한 댓글 본문", { exact: true }).waitFor();
    assert.equal(await comments.locator("time[datetime='2026-12-17T01:00:00Z']").count(), 1);
    assert.equal(await button("내 댓글 삭제").count(), 0);
    assert.equal(await feed.locator("textarea").count(), 0);
    await modalScreenshots("record-comments", comments);
    await draft.fill("새 댓글 본문");
    await page.keyboard.press("Escape");
    await commentButton.and(page.locator(":focus")).waitFor();
    await commentButton.click();
    assert.equal(await draft.inputValue(), "새 댓글 본문");
    await button("댓글 작성").click();
    await comments.getByRole("alert").waitFor();
    assert.equal(await draft.inputValue(), "새 댓글 본문");
    failComment = false;
    await button("댓글 작성").click();
    await comments.getByRole("list").getByText("새 댓글 본문", { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), "");
    await button("내 댓글 삭제").click();
    await respondToConfirmation(page, /이 댓글을 삭제할까요/, { cancel: true });
    await button("내 댓글 삭제").and(page.locator(":focus")).waitFor();
    await button("내 댓글 삭제").click();
    await respondToConfirmation(page, /이 댓글을 삭제할까요/);
    await comments.getByText("새 댓글 본문", { exact: true }).waitFor({ state: "detached" });
    await comments.getByText("이전한 댓글 본문", { exact: true }).waitFor();
    await button("댓글 닫기").click();
    await commentButton.and(page.locator(":focus")).waitFor();
    const notices = dialog("내 알림");
    const noticeButton = sharedButton("내 알림 1개");
    await noticeButton.click();
    await notices.getByText("공유 알림 본문", { exact: true }).waitFor();
    assert.equal(await notices.locator("time[datetime='2026-12-17T01:00:00Z']").count(), 1);
    await button("읽음 처리").waitFor();
    await modalScreenshots("record-notices", notices);
    await page.keyboard.press("Escape");
    await noticeButton.and(page.locator(":focus")).waitFor();

    await sharedButton("즐겨찾기 해제").click();
    await sharedButton("즐겨찾기 추가").click();
    await sharedButton("즐겨찾기 해제").waitFor();
    await button("공간 알림 열기").click();
    const inbox = dialog("공간 알림");
    await inbox.getByRole("list", { name: "공간 알림 목록" }).getByText("공유 알림 제목").waitFor();
    const unreadOnly = button("읽지 않은 알림만");
    await unreadOnly.click();
    assert.equal(await unreadOnly.getAttribute("aria-pressed"), "true");
    await button("공유 알림 제목 읽음 처리").click();
    await inbox.getByText("표시할 읽지 않은 알림이 없어요.").waitFor();
    await unreadOnly.click();
    await inbox.getByText(/^읽음 ·/).waitFor();
    const preferencesTab = inbox.getByRole("tab", { name: "알림 수신 설정" });
    const inApp = inbox.getByRole("checkbox", { name: "인앱 알림", exact: true });
    const email = inbox.getByRole("checkbox", { name: "이메일 알림", exact: true });
    const webhook = inbox.getByRole("checkbox", { name: /Webhook 알림/ });
    await preferencesTab.click();
    await inApp.waitFor();
    assert.ok(await inApp.isChecked());
    assert.ok(await webhook.isDisabled());
    const saveNoticePreferences = button("알림 설정 저장");
    assert.ok(await saveNoticePreferences.isDisabled());
    await inApp.uncheck();
    await email.check();
    failPreferenceSave = true;
    await saveNoticePreferences.click();
    await inbox.getByRole("alert").getByText("알림 수신 설정을 저장하지 못했어요. 다시 시도해 주세요.").waitFor();
    await saveNoticePreferences.and(page.locator(":disabled")).waitFor();
    assert.ok(await inApp.isChecked());
    assert.ok(!(await email.isChecked()));
    failPreferenceSave = false;
    await inApp.uncheck();
    await email.check();
    await saveNoticePreferences.click();
    await inbox.getByRole("status").getByText("알림 수신 설정을 저장했어요.").waitFor();
    await inbox.getByRole("tab", { name: "알림 목록" }).click();
    await inbox.getByText("공유 알림 제목", { exact: true }).waitFor();
    failPreferences = true;
    await preferencesTab.click();
    await inbox.getByRole("alert").getByText("정보를 불러오지 못했어요.").waitFor();
    assert.equal(await inApp.count(), 0);
    failPreferences = false;
    await inbox.getByRole("button", { name: "다시 시도", exact: true }).click();
    await email.waitFor();
    assert.ok(!(await inApp.isChecked()));
    assert.ok(await email.isChecked());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "notification preferences overflow");
    await button("공간 알림 닫기").click();
    await noticeButton.click();
    await notices.getByText("공유 알림 본문", { exact: true }).waitFor();
    assert.equal(await button("읽음 처리").count(), 0);
    await button("내 알림 닫기").click();

    const manage = sharedButton("공유 대상 관리");
    await manage.click();
    const recipients = dialog("공유 대상 관리");
    await chooseOption(recipients.getByLabel("공유 대상 추가", { exact: true }), "peer2");
    await modalScreenshots("record-recipients", recipients);
    await button("선택한 사용자와 공유").click();
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/recipients/peer2") && method === "PUT"));
    await respondToConfirmation(page, /다른 동료.*기존 댓글 전체/s, { cancel: true });
    await button("선택한 사용자와 공유").and(page.locator(":focus")).waitFor();
    await button("선택한 사용자와 공유").click();
    await respondToConfirmation(page, /다른 동료.*기존 댓글 전체/s);
    await button("다른 동료 공유 해제").click();
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/recipients/peer2") && method === "DELETE"));
    await respondToConfirmation(page, /다른 동료.*더 이상/s);
    await button("다른 동료 공유 해제").waitFor({ state: "detached" });
    await button("동료 공유 해제").waitFor();
    await button("공유 대상 관리 닫기").click();
    await manage.and(page.locator(":focus")).waitFor();

    await sharedButton("기존 공동 이슈 해결").click();
    await resolveDialog.getByLabel("해결 내용 (선택)", { exact: true }).fill("해결 결과를 기록했어요");
    failCompletion = true;
    await button("해결 확인").click();
    await resolveDialog.getByRole("alert").waitFor();
    assert.equal(await resolveDialog.getByRole("textbox").inputValue(), "해결 결과를 기록했어요");
    failCompletion = false;
    await button("해결 확인").click();
    await sharedRecord.getByText("해결 결과를 기록했어요", { exact: true }).waitFor();
    assert.ok(calls.some(({ path, method, body }) => path === "/api/workspaces/studio/records/shared-issue"
      && method === "PATCH" && body.done && body.resolution === "해결 결과를 기록했어요"));
    await button("기존 공동 이슈 공유 중지").click();
    await respondToConfirmation(page, /공유 대상 모두/, { cancel: true });
    await button("기존 공동 이슈 공유 중지").and(page.locator(":focus")).waitFor();
    await button("기존 공동 이슈 공유 중지").click();
    await respondToConfirmation(page, /공유 대상 모두/);
    await button("기존 공동 이슈 공유 중지").waitFor({ state: "detached" });
    await sharedRecord.getByText("나만", { exact: true }).waitFor();

    await openView("설정");
    await sharedReview.getByRole("list", { name: "이전이 보류된 기록" }).waitFor();
    assert.equal(await button("불완전한 공유 업무 이전 검토").count(), 0);
    await sharedReview.getByRole("listitem").filter({ hasText: "불완전한 공유 업무" })
      .getByText("관련 데이터가 있어 지금은 옮길 수 없어요.").waitFor();
    await button("복수 공유 목표 이전 검토").click();
    const multiConfirm = dialog("복수 공유 목표 이전 확인");
    await multiConfirm.getByText(/기존 공유 대상 2명만/).waitFor();
    const multiList = multiConfirm.getByRole("list", { name: "기존 공유 대상" });
    for (const { recipient_id, recipient_name } of multi.recipients) {
      await multiList.getByRole("listitem").filter({ has: page.getByText(recipient_name, { exact: true }) })
        .getByText(recipient_id, { exact: true }).waitFor();
    }
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/goal/multi-goal") && method === "POST"));
    await button("지정 사용자 유지하고 이전").click();
    await sharedReview.getByText(/선택한 조직으로 옮겼어요/).waitFor();
    await button("업무 홈").click();
    await openFullWork();
    await feed.getByRole("heading", { name: multi.title, exact: true }).locator("..")
      .getByText("지정 사용자: 동료, 다른 동료", { exact: true }).waitFor();

    await openView("설정");
    await sharedReview.getByRole("list", { name: "이전이 보류된 기록" }).waitFor();
    assert.equal(await button("불완전한 공유 묶음 이전 검토").count(), 0);
    await sharedReview.getByRole("list", { name: "이전이 보류된 기록" })
      .getByText("이전 공유 대상의 이력이 남았어요.", { exact: false }).waitFor();
    assert.equal(await button("연결된 비공개 목표 이전 검토").count(), 0);
    await button("연결 공유 이슈 이전 검토").click();
    const groupedConfirm = dialog("연결 공유 이슈 이전 확인");
    const groupedList = groupedConfirm.getByRole("list", { name: "함께 이전할 공유 기록" });
    for (const { title, recipients: [recipient] } of connected.filter(entry => !entry.private)) {
      const row = groupedList.getByRole("listitem").filter({ hasText: title });
      await row.getByText(recipient.recipient_name, { exact: true }).waitFor();
      await row.getByText(recipient.recipient_id, { exact: true }).waitFor();
      assert.equal(await row.getByRole("list", { name: "기존 공유 대상" }).getByRole("listitem").count(), 1);
    }
    await groupedList.getByText("숨김 유지", { exact: true }).waitFor();
    await groupedList.getByText(/나만 보기.*스튜디오 조직 내/).waitFor();
    const approvePrivate = groupedConfirm.getByRole("checkbox");
    assert.ok(await button("공유 대상 유지하고 묶음 이전").isDisabled());
    await button("이전 취소").and(page.locator(":focus")).waitFor();
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/issue/connected-issue") && method === "POST"));
    await approvePrivate.check();
    await button("공유 대상 유지하고 묶음 이전").click();
    await groupedConfirm.getByRole("alert").getByText("연결 상태가 변경됐어요.").waitFor();
    assert.equal(await button("공유 대상 유지하고 묶음 이전").count(), 0);
    await button("검토 목록 새로고침").click();
    await button("연결 공유 이슈 이전 검토").click();
    assert.ok(await button("공유 대상 유지하고 묶음 이전").isDisabled());
    await approvePrivate.check();
    await button("공유 대상 유지하고 묶음 이전").click();
    await sharedReview.getByText(/선택한 조직으로 옮겼어요/).waitFor();
    for (const { title } of connected.filter(entry => !entry.private)) {
      await button(title + " 이전 검토").waitFor({ state: "detached" });
    }
    await button("업무 홈").click();
    await openFullWork();
    for (const { title, recipients: [recipient] } of connected.filter(entry => !entry.private)) {
      await feed.getByRole("heading", { name: title, exact: true }).locator("..")
        .getByText("지정 사용자: " + recipient.recipient_name, { exact: true }).waitFor();
    }
    await feed.getByRole("heading", { name: "연결된 비공개 목표" }).locator("..").getByText("나만", { exact: true }).waitFor();

    await button("조직 관리").click();
    await button("동료 구성원 제외").click();
    await dialog("구성원 제외").getByRole("button", {name:"취소"}).and(page.locator(":focus")).waitFor();
    await button("취소").click();
    await button("동료 구성원 제외").and(page.locator(":focus")).waitFor();
    await button("동료 구성원 제외").click();
    await button("제외 확인").click();
    await button("동료 구성원 제외").waitFor({ state: "detached" });

    await page.getByRole("button", { name: /^공간 전환:/ }).click();
    await button("조직 만들기 및 참여").click();
    await label("받은 초대 코드").fill("partner-code");
    await button("참여하기").click();
    await button("협력 조직").waitFor();
    await label("받은 초대 코드").waitFor({ state: "hidden" });
    await sharedRecord.waitFor({ state: "detached" });
    await openFullWork();
    assert.ok(!calls.some(({ path }) => path.endsWith("/partner/hidden-records")));
    assert.equal(await feed.getByRole("heading", { name: "받은 공동 목표" }).count(), 0);
    const manageHidden = button("숨긴 공유 기록 관리");
    await manageHidden.click();
    await button("받은 공동 목표 숨김 해제").click();
    await dialog("숨긴 공유 기록").locator('[data-slot="empty"]').waitFor();
    await page.keyboard.press("Escape");
    await manageHidden.and(page.locator(":focus")).waitFor();
    await button("받은 공동 목표 숨기기").click();
    await manageHidden.click();
    await button("받은 공동 목표 숨김 해제").click();
    await dialog("숨긴 공유 기록").locator('[data-slot="empty"]').waitFor();
    await page.keyboard.press("Escape");
    await button("받은 공동 목표 달성").click();
    await dialog("목표 달성").getByRole("button", { name: "달성 확인" }).click();
    const receivedRecord = feed.getByRole("heading", { name: "받은 공동 목표", exact: true }).locator("..");
    await receivedRecord.getByText("달성", { exact: true }).waitFor();
    assert.equal(await button("받은 공동 목표 다시 열기").count(), 0);
    assert.equal(await button("받은 공동 목표 공유 중지").count(), 0);
    assert.equal(await receivedRecord.getByText("공유 대상 관리", { exact: true }).count(), 0);
    await button("조직 정보").click();
    assert.equal(await button("구성원 초대").count(), 0);
    assert.equal(await button("팀 만들기").count(), 0);
    assert.equal(await button("프로젝트 만들기").count(), 0);
    assert.ok(calls.some(({ path, body }) => path === "/api/workspaces/join" && body.code === "partner-code"));
    assert.ok(calls.some(({ path, body }) => path === "/api/workspaces/studio/invitations" && body.login_id === "colleague"));
    assert.ok(calls.some(({ path, method }) => path === "/api/workspaces/studio/teams/teams-0/members/peer" && method === "PUT"));
    await button("나의 공간").click();
    await button("공간 전환: 나의 공간").waitFor();
    await openFullWork();
    await page.getByText("나만 보는 업무", { exact: true }).waitFor();
    await taskChooser.getByRole("radio", { name: "칸반", checked: true }).waitFor();
    assert.equal(await label("발급된 초대 코드").count(), 0);
    await button("스튜디오").click();
    await button("조직 관리").click();
    const change = page.getByRole("dialog", { name: "조직 관리 변경 확인", exact: true });
    assert.equal(await button("조직 탈퇴").count(), 0);
    await button("다른 동료 관리자 지정").click();
    await change.waitFor();
    await change.getByText("스튜디오 · 다른 동료 (peer2)", { exact: true }).waitFor();
    await button("변경 취소").and(page.locator(":focus")).waitFor();
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/members/peer2/role") && method === "PATCH"));
    await modalScreenshots("organization-confirmation", change);
    await button("변경 취소").click();
    await change.waitFor({ state: "detached" });
    await button("다른 동료 관리자 지정").and(page.locator(":focus")).waitFor();
    await button("다른 동료 관리자 지정").click();
    await button("관리자 지정 확인").click();
    await button("다른 동료 관리자 해제").waitFor();
    await button("다른 동료 관리자 해제").click();
    await button("관리자 해제 확인").click();
    await button("다른 동료 관리자 지정").waitFor();
    assert.deepEqual(calls.filter(({ path, method }) => path.endsWith("/members/peer2/role") && method === "PATCH")
      .map(({ body }) => body), [{ role: "admin" }, { role: "member" }]);

    assert.equal(await button("관리 이력 열기").count(), 0);
    const auditRegion = page.getByRole("region", { name: "조직 관리 이력", exact: true });
    await auditRegion.getByText("대상: 다른 동료", { exact: true }).first().waitFor();
    assert.ok(calls.some(({ path, method }) => path === "/api/workspaces/studio/audit" && method === "GET"));

    await button("다른 동료 소유권 이전").click();
    await change.waitFor();
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/ownership") && method === "POST"));
    await button("소유권 이전 확인").click();
    await button("조직 탈퇴").waitFor();
    await button("조직 정보").waitFor();
    await auditRegion.waitFor({ state: "detached" });
    assert.equal(await button("다른 동료 관리자 지정").count(), 0);
    assert.equal(await button("구성원 초대").count(), 0);
    assert.ok(calls.some(({ path, method, body }) => path === "/api/workspaces/studio/ownership"
      && method === "POST" && body.user_id === "peer2"));
    await button("조직 탈퇴").click();
    await change.waitFor();
    await change.getByText("나만 보던 기록도 다시 볼 수 없고", { exact: false }).waitFor();
    assert.ok(!calls.some(({ path, method }) => path.endsWith("/leave") && method === "POST"));
    await button("조직 탈퇴 확인").click();
    await button("스튜디오").waitFor({ state: "detached" });
    await sharedRecord.waitFor({ state: "detached" });
    await openFullWork();
    await page.getByText("나만 보는 업무", { exact: true }).waitFor();
    assert.ok(calls.some(({ path, method }) => path === "/api/workspaces/studio/leave" && method === "POST"));
    async function captureShell(name) {
      if (process.env.SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.SCREENSHOT_DIR, name + "-" + page.viewportSize().width + ".png"), animations: "disabled",
      });
    }
    const switcher = button("공간 전환: 나의 공간");
    const spacePicker = dialog("공간 선택");
    for (const width of [360, 768, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Space screen overflows at " + width);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.lang === "ko" &&
        Array.from(document.fonts).some(face => face.family.includes("Pretendard") && face.status === "loaded")),
        "the Korean font must actually be loaded");
      assert.ok(await taskLink.evaluate(el => el.getBoundingClientRect().bottom < innerHeight), "first task below the fold at " + width);
      assert.equal(await viewButtons.count(), 6);
      assert.ok(await viewButtons.evaluateAll(buttons => buttons.every(el =>
        el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth)), "clipped view picker");
      await assertContentBounds(page);
      if (width >= 1440) {
        const top = await filters.getByRole("combobox").evaluateAll(nodes =>
          nodes.map(el => Math.round(el.getBoundingClientRect().top)));
        assert.equal(top.length, 2);
        assert.equal(top[0], top[1], "desktop filters belong in one toolbar row");
      }
      await captureShell("workspace-home-full");
      if (width === 360) {
        assert.ok(!await statusFilter.isVisible());
        await filterToggle.focus();
        await page.keyboard.press("Enter");
        await captureShell("workspace-filters");
        await chooseOption(statusFilter, "pending", { keyboard: true, expectedLabel: "미완료만" });
        assert.equal(await selectedValue(statusFilter), "pending");
        assert.match(await filterToggle.getAttribute("aria-describedby"), /-active$/);
        await taskLink.waitFor();
        await chooseOption(statusFilter, "done", { keyboard: true });
        await taskArea.getByText("1건 중 0건", { exact: true }).waitFor();
        await filterToggle.click();
        assert.equal(await filterToggle.getAttribute("aria-expanded"), "false");
        await filterToggle.click();
        assert.equal(await selectedValue(statusFilter), "done");
        await button("조건 초기화").click();
        await taskLink.waitFor();
        await filterToggle.click();
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      await switcher.click();
      await spacePicker.getByRole("combobox", { name: "공간 이름 검색" }).and(page.locator(":focus")).waitFor();
      await captureShell("workspace-switch");
      await spacePicker.getByRole("combobox", { name: "공간 이름 검색" }).fill("스튜디오");
      await spacePicker.getByText("일치하는 공간이 없어요.").waitFor();
      await page.keyboard.press("Escape");
      await switcher.and(page.locator(":focus")).waitFor();
    }

    await page.setViewportSize({ width: 360, height: 900 });
    await button("메뉴 열기").waitFor();
    assert.ok(!(await button("나의 공간").isVisible()));
    const drawer = dialog("공간 메뉴");
    const beforeMenu = await layoutState();
    await button("메뉴 열기").click();
    await drawer.getByRole("button", { name: "나의 공간", exact: true }).waitFor();
    assert.deepEqual(await layoutState(), beforeMenu);
    await captureShell("workspace-menu");
    await page.keyboard.press("Control+k");
    assert.equal(await dialog("공간 검색").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Open mobile menu overflows");
    await page.keyboard.press("Escape");
    await button("메뉴 열기").and(page.locator(":focus")).waitFor();
    await page.getByRole("button", { name: /^공간 전환:/ }).click();
    await button("조직 만들기 및 참여").click();
    await dialog("조직 만들기 및 참여").getByRole("button", { name: "조직 만들기 및 참여 닫기" }).and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^공간 전환:/ }).and(page.locator(":focus")).waitFor();
    await button("메뉴 열기").click();
    await button("메뉴 닫기").click();
    await button("나의 공간").waitFor({ state: "hidden" });
    await button("메뉴 열기").click();
    await button("협력 조직").click();
    await drawer.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: "업무 홈", exact: true }).and(page.locator(":focus")).waitFor();
    await button("메뉴 열기").waitFor();
    await openFullWork();
    await feed.getByRole("heading", { name: "받은 공동 목표", exact: true }).waitFor();
    assert.equal(await page.getByText("나만 보는 업무", { exact: true }).count(), 0);

    await button("공간 전환: 협력 조직").click();
    await spacePicker.getByRole("combobox", { name: "공간 이름 검색" }).fill("나의");
    await spacePicker.getByRole("combobox", { name: "공간 이름 검색" }).press("Enter");
    await page.waitForURL(origin + "/workspaces?space=personal");
    await switcher.waitFor();
    await openFullWork();
    await page.getByText("나만 보는 업무", { exact: true }).waitFor();
    await button("메뉴 열기").click();
    await drawer.waitFor();
    await page.setViewportSize({ width: 768, height: 900 });
    await drawer.waitFor({ state: "hidden" });
    await button("나의 공간").waitFor();
    installationRole = "admin";
    const afterRoleChange = calls.length;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + "/workspaces");
    await openFullWork();
    const installationLink = page.getByRole("link", { name: "설치 관리", exact: true });
    assert.equal(await installationLink.getAttribute("href"), "/admin");
    await button("기록 작성").click();
    await label("기록 제목").fill("설치 관리자의 업무");
    await button("기록 추가").click();
    await feed.getByRole("heading", { name: "설치 관리자의 업무", exact: true }).waitFor();
    assert.ok(calls.slice(afterRoleChange).some(({ path, method, body }) =>
      path === "/api/workspaces/personal/records" && method === "POST" && body.title === "설치 관리자의 업무"));
    assert.ok(!calls.slice(afterRoleChange).some(({ path }) => path.startsWith("/api/admin/")));

    await page.goto(origin + "/workspaces?space=partner");
    await openFullWork();
    await feed.getByRole("heading", { name: "받은 공동 목표", exact: true }).waitFor();
    assert.equal(await button("협력 조직").getAttribute("aria-pressed"), "true");
    await button("나의 공간").click();
    await button("공간 전환: 나의 공간").waitFor();
    await openFullWork();
    await feed.getByRole("heading", { name: "설치 관리자의 업무", exact: true }).waitFor();
    await page.goBack();
    await button("공간 전환: 협력 조직").waitFor();
    await openFullWork();
    await feed.getByRole("heading", { name: "받은 공동 목표", exact: true }).waitFor();

    const reports = section("기본 보고서");
    assert.ok(!calls.some(({ path }) => path.endsWith("/reports")));
    await openView("보고서");
    await reports.getByText("생성한 보고서가 없어요.", { exact: true }).waitFor();
    const emptyReport = await reports.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const heading = el.querySelector('[data-slot="empty-header"]').getBoundingClientRect();
      const action = el.querySelector("button").getBoundingClientRect();
      return [innerHeight - bounds.bottom, (heading.top + action.bottom - bounds.top - bounds.bottom) / 2,
        (heading.left + heading.right - bounds.left - bounds.right) / 2];
    });
    assert.ok(emptyReport.every(delta => Math.abs(delta) < 2), "empty report alignment: " + emptyReport);
    await button("보고서 생성").click();
    await reports.getByRole("status").getByText(/전체 2건 · 완료 1건/).waitFor();
    const download = page.waitForEvent("download");
    await button("DOCX 내려받기").click();
    assert.equal((await download).suggestedFilename(), "workspace-report.docx");
    staleReport = true;
    await button("DOCX 내려받기").click();
    await reports.getByRole("alert").getByText(/보고서를 다시 생성해 주세요/).waitFor();
    await button("나의 공간").click();
    await openView("보고서");
    await reports.getByText("생성한 보고서가 없어요.", { exact: true }).waitFor();
    assert.equal(await button("DOCX 내려받기").count(), 0);
    assert.ok(calls.some(({ path, method }) => path === "/api/workspaces/partner/reports" && method === "POST"));
    assert.ok(calls.some(({ path, method }) => path === "/api/workspaces/personal/reports" && method === "GET"));

    await button("업무 홈").click();
    await openFullWork();
    const beforeUnknownSpace = calls.length;
    await page.getByRole("link", { name: "나만 보는 업무", exact: true }).click();
    const taskPreview = dialog("할 일 상세");
    await taskPreview.getByRole("heading", {name:"나만 보는 업무", exact:true}).waitFor();
    assert.equal(await feed.count(), 0);
    await taskPreview.getByRole("button", {name:"상세 닫기"}).click();
    await taskPreview.waitFor({state:"hidden"});
    await page.getByRole("tab", { name:"전체 업무", selected:true }).waitFor();
    await page.getByRole("link", {name:"나만 보는 업무",exact:true}).and(page.locator(":focus")).waitFor();
    await recordSearch.fill("개인 이슈");
    const originList = page.url();
    await feed.getByRole("link", { name: "개인 이슈", exact: true }).click();
    const issuePreview = dialog("이슈 상세");
    await issuePreview.getByRole("heading", { name: "개인 이슈", exact: true }).waitFor();
    assert.equal(await issuePreview.getByText("나만 보는 업무", { exact: true }).count(), 0);
    const direct = page.url();
    await page.keyboard.press("Escape");
    await page.waitForURL(originList);
    assert.equal(await recordSearch.inputValue(), "개인 이슈");
    await page.goForward();
    await issuePreview.waitFor();
    await page.goto(direct);
    await page.getByRole("heading", {name:"업무 상세"}).waitFor();
    assert.equal(await issuePreview.count(), 0);
    await page.getByRole("link", {name:"이 공간의 업무 홈으로"}).waitFor();
    await page.goto(origin + "/workspaces?space=partner&kind=issue&id=personal-record-0");
    await page.getByText("기록을 찾을 수 없거나 열람 권한이 없어요.").waitFor();
    assert.equal(await page.getByText("개인 이슈", { exact: true }).count(), 0);
    await page.goto(origin + "/workspaces?space=not-a-member&view=manage");
    await button("나의 공간").waitFor();
    await openFullWork();
    await feed.getByRole("heading", { name: "설치 관리자의 업무", exact: true }).waitFor();
    assert.equal(await button("나의 공간").getAttribute("aria-pressed"), "true");
    assert.ok(!calls.slice(beforeUnknownSpace).some(({ path }) => path.startsWith("/api/workspaces/not-a-member/")));
    mcpEnabled = false;
    const beforeDisabled = calls.length;
    const flagResponse = page.waitForResponse(r => r.url() === origin + "/api/features");
    await page.goto(origin + "/workspaces?space=personal&view=manage");
    await flagResponse;
    await button("프로젝트 만들기").waitFor();
    assert.equal(await tokenPanel.count(), 0);
    assert.ok(!calls.slice(beforeDisabled).some(({ path }) => path.includes("/mcp-tokens")));

    // Run the calendar scenario after the existing personal report/search counts.
    // 2032-03-02 00:30 in Korea; browser UTC date is still March 1.
    await page.clock.setFixedTime(new Date("2032-03-01T15:30:00Z"));
    const scheduled = { id: "span-task", title: "월을 넘는 할 일", visibility: "private", mine: true,
      status: "open", done: false, priority: "normal", start_date: "2032-02-28", due_date: "2032-03-02" };
    tasks.personal.push(scheduled,
      { ...scheduled, id: "due-only", title: "마감일만 지정", start_date: null, due_date: "2032-03-01" },
      { ...scheduled, id: "completed-date", title: "완료한 일정", status: "done", done: true,
        start_date: "2032-03-01", due_date: null },
      { ...scheduled, id: "undated", title: "일정 없는 할 일", start_date: null, due_date: null });
    await page.goto(origin + "/workspaces?space=personal");
    await openFullWork();
    const calendarToggle = taskView("캘린더");
    const calendar = section("할 일 캘린더");
    const dateButton = (date, count) => calendar.getByRole("button", { name: date + " · " + count + "건", exact: true });
    const calendarLink = (name) => calendar.getByRole("link", { name, exact: true });
    const monthButton = view => view.getByRole("button", { name: /^표시할 월:/ });
    const month = monthButton(calendar);
    const monthPicker = dialog("연도와 월 선택");
    const yearInput = monthPicker.getByRole("textbox", { name: "연도" });
    async function chooseMonth(trigger, value) {
      const [year, number] = value.split("-");
      await trigger.click();
      await yearInput.fill(year);
      await monthPicker.getByRole("button", { name: Number(number) + "월", exact: true }).click();
      await monthPicker.waitFor({ state: "hidden" });
      assert.equal(await trigger.getAttribute("value"), value);
    }
    await calendarToggle.click();
    await calendar.getByRole("button", { name: "오늘", exact: true }).click();
    await calendar.locator('button[aria-current="date"][aria-pressed="true"]').waitFor();
    await chooseMonth(month, "2032-01");
    await month.press("Enter");
    await monthPicker.getByRole("button", { name: "1월", pressed: true, exact: true }).waitFor();
    await monthPicker.getByRole("button", { name: "이전 연도" }).click();
    assert.equal(await yearInput.inputValue(), "2031");
    await yearInput.fill("0000");
    assert.ok(await monthPicker.getByRole("button", { name: "2월", exact: true }).isDisabled());
    await yearInput.fill("2032");
    await modalScreenshots("month-picker", monthPicker);
    await page.keyboard.press("Escape");
    await month.and(page.locator(":focus")).waitFor();
    assert.equal(await month.getAttribute("value"), "2032-01");
    await dateButton("2032-01-01", 0).press("ArrowLeft");
    await dateButton("2031-12-31", 0).and(page.locator(':focus[aria-pressed="true"]')).waitFor();
    await dateButton("2031-12-31", 0).press("ArrowDown");
    await dateButton("2032-01-07", 0).and(page.locator(':focus[aria-pressed="true"]')).waitFor();
    await chooseMonth(month, "2032-02");
    await dateButton("2032-02-28", 1).press("Enter");
    const spanHref = await calendarLink(scheduled.title).getAttribute("href");
    await dateButton("2032-02-28", 1).press("ArrowRight");
    await dateButton("2032-02-29", 1).and(page.locator(':focus[aria-pressed="true"]')).waitFor();
    assert.equal(await calendarLink(scheduled.title).getAttribute("href"), spanHref);
    await calendar.getByRole("button", { name: "다음 달", exact: true }).click();
    const periodView = name => calendar.getByRole("radiogroup", { name: "보기 단위" }).getByRole("radio", { name, exact:true });
    const gridBar = calendar.getByRole("grid").getByRole("button", { name: /월을 넘는 할 일/ });
    await gridBar.waitFor();
    assert.ok(await gridBar.evaluate(el => el.offsetWidth > el.parentElement.clientWidth * 1.9), "multi-day bar must span two cells");
    await gridBar.click();
    await periodView("일").and(page.locator(":focus")).waitFor();
    await calendarLink(scheduled.title).waitFor();
    await periodView("월").click();
    await calendar.getByRole("button", { name:"2032-03-01 일정 1건 더 보기" }).click();
    await periodView("일").and(page.locator('[aria-checked="true"]')).waitFor();
    await calendarLink("완료한 일정").waitFor();
    await periodView("주").click();
    assert.equal(await calendar.getByRole("grid").locator("tbody tr").count(), 1);
    await periodView("목록").click();
    const agenda = calendar.getByRole("list", { name: "기간별 일정" });
    assert.equal(await agenda.getByText(scheduled.title, { exact: true }).count(), 1);
    await agenda.getByText("마감일만 지정", { exact: true }).click();
    await calendarLink("마감일만 지정").waitFor();
    await periodView("월").click();
    await calendar.getByRole("button", { name:"2032-03-03 할 일 작성", exact:true }).click();
    const slotDialog = dialog("할 일 작성");
    assert.equal(await slotDialog.getByLabel("시작일").getAttribute("value"), "2032-03-03");
    assert.equal(await slotDialog.getByLabel("마감일").getAttribute("value"), "2032-03-03");
    await page.keyboard.press("Escape");
    await slotDialog.waitFor({ state: "hidden" });
    await dateButton("2032-03-01", 3).click();
    assert.equal(await calendarLink(scheduled.title).getAttribute("href"), spanHref);
    await calendarLink("마감일만 지정").waitFor();
    await calendarLink("완료한 일정").waitFor();
    await setStatus("pending");
    await dateButton("2032-03-01", 2).waitFor();
    assert.equal(await calendarLink("완료한 일정").count(), 0);
    await setStatus("all");
    await dateButton("2032-03-02", 1).click();
    await calendarLink(scheduled.title).waitFor();
    assert.equal(await calendarLink("마감일만 지정").count(), 0);

    await calendar.getByRole("button", { name: "날짜 미정 1건", exact: true }).click();
    await calendarLink("일정 없는 할 일").waitFor();
    await calendar.getByRole("button", { name: "이전 달", exact: true }).click();
    await dateButton("2032-02-29", 1).click();
    await calendar.getByRole("button", { name: "선택한 날짜에 할 일 작성", exact: true }).click();
    const calendarComposer = dialog("할 일 작성");
    const composeTask = calendarComposer.getByRole("form", { name: "할 일 등록" });
    await composeTask.getByLabel("할 일 제목").and(page.locator(":focus")).waitFor();
    assert.equal(await composeTask.getByLabel("시작일").getAttribute("value"), "2032-02-29");
    assert.equal(await composeTask.getByLabel("마감일").getAttribute("value"), "2032-02-29");
    await composeTask.getByLabel("할 일 제목").fill("윤일에 추가한 업무");
    await composeTask.getByRole("button", { name: "할 일 추가", exact: true }).click();
    await calendarComposer.waitFor({ state: "hidden" });
    await dateButton("2032-02-29", 2).waitFor();
    const leapHref = await calendarLink("윤일에 추가한 업무").getAttribute("href");
    const leapPost = taskCalls().filter(({ method }) => method === "POST").at(-1).body;
    assert.deepEqual([leapPost.start_date, leapPost.due_date], ["2032-02-29", "2032-02-29"]);

    await taskView("목록").click();
    const leapLink = taskArea.getByRole("link", { name: "윤일에 추가한 업무", exact: true });
    assert.equal(await leapLink.getAttribute("href"), leapHref);
    await taskArea.getByRole("button", { name: "윤일에 추가한 업무 속성 수정", exact: true }).click();
    const editLeap = dialog("할 일 속성 수정");
    await chooseDate(editLeap.getByLabel("마감일"), "2032-03-02");
    await editLeap.getByRole("button", { name: "변경 저장", exact: true }).click();
    await editLeap.waitFor({ state: "hidden" });
    await taskView("칸반").click();
    assert.equal(await leapLink.getAttribute("href"), leapHref);
    await calendarToggle.click();
    await chooseMonth(month, "2032-04");
    await chooseMonth(month, "2032-03");
    await dateButton("2032-03-02", 2).click();
    assert.equal(await calendarLink("윤일에 추가한 업무").getAttribute("href"), leapHref);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const grid = calendar.getByRole("grid");
      await grid.waitFor();
      assert.equal(await grid.locator("thead th").count(), 7);
      if (width === 360) {
        await grid.getByRole("button", {name:"2032-03-02 일정 전체 보기"}).click();
        await calendarLink("윤일에 추가한 업무").waitFor();
        await periodView("월").click();
      }
      assert.ok(await grid.evaluate(table => {
        const area = table.parentElement.getBoundingClientRect();
        const rect = table.getBoundingClientRect();
        return rect.left >= area.left - 1 && rect.right <= area.right + 1;
      }), "calendar spills into agenda " + width);
      assert.ok(await calendar.evaluate(el => el.scrollWidth <= el.clientWidth), "calendar overflow " + width);
      if (process.env.SCREENSHOT_DIR) {
        await calendar.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await calendar.screenshot({ animations: "disabled", path: path.join(process.env.SCREENSHOT_DIR, "calendar-" + width + ".png") });
      }
    }
    await page.reload();
    await openFullWork();
    await taskChooser.getByRole("radio", { name: "캘린더", checked: true }).waitFor();

    const taskTable = taskArea.getByRole("table", { name: "할 일 테이블", exact: true });
    const tableRow = (name) => taskTable.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
    const taskSearch = taskArea.getByLabel("할 일 검색", { exact: true });
    const timeline = section("할 일 타임라인");
    const dashboard = section("할 일 대시보드");
    const namedTask = (view, name) => view.getByRole("link", { name, exact: true });

    await chooseMonth(month, "2032-03");
    const beforeTaskViews = taskCalls().length;
    await taskView("타임라인").click();
    assert.equal(await monthButton(timeline).getAttribute("value"), "2032-03");
    assert.equal(await namedTask(timeline, scheduled.title).getAttribute("href"), spanHref);
    await namedTask(timeline, "일정 없는 할 일").waitFor();
    assert.equal(await timeline.locator('[data-timeline-marker="day"]').count(), 2);
    assert.equal(await timeline.locator('[data-timeline-marker="range"]').count(), 2);
    await taskView("대시보드").click();
    assert.equal(await namedTask(dashboard, scheduled.title).getAttribute("href"), spanHref);
    await namedTask(dashboard, scheduled.title).getByText("오늘 마감", { exact: true }).waitFor();
    await namedTask(dashboard, "마감일만 지정").getByText("마감 지남", { exact: true }).waitFor();
    await dashboard.getByRole("status").getByText("전체 6건 · 완료 1건 · 남은 할 일 5건", { exact: true }).waitFor();
    assert.equal(await dashboard.getByRole("progressbar", { name: "할 일 완료율" }).getAttribute("aria-valuenow"), "17");
    assert.equal(await dashboard.getByRole("progressbar", { name: "할 일 완료율" }).getAttribute("aria-valuetext"), "6건 중 1건 완료");
    await taskView("테이블").click();
    assert.equal(await namedTask(taskTable, scheduled.title).getAttribute("href"), spanHref);
    assert.equal(taskCalls().length, beforeTaskViews, "changing views refetched tasks");

    const dueSort = taskTable.getByRole("button", { name: "마감일 정렬", exact: true });
    const dueHeader = taskTable.getByRole("columnheader").filter({ has: page.getByRole("button", { name: "마감일 정렬", exact: true }) });
    const tableLinks = () => taskTable.getByRole("link").allTextContents();
    const checkDueOrder = async (first, second) => {
      const titles = await tableLinks();
      const [a, b, undatedIndex] = [first, second, "일정 없는 할 일"].map(title => titles.indexOf(title));
      assert.ok(a >= 0 && b > a && undatedIndex > b, JSON.stringify(titles));
    };
    await dueSort.click();
    await dueHeader.and(page.locator('[aria-sort="ascending"]')).waitFor();
    await checkDueOrder("마감일만 지정", scheduled.title);
    await dueSort.click();
    await dueHeader.and(page.locator('[aria-sort="descending"]')).waitFor();
    await checkDueOrder(scheduled.title, "마감일만 지정");

    await chooseOption(statusFilter, "open");
    await chooseOption(priorityFilter, "normal");
    assert.equal(await namedTask(taskTable, "완료한 일정").count(), 0);
    await taskSearch.fill("월을 넘는");
    assert.deepEqual(await tableLinks(), [scheduled.title]);
    await taskView("대시보드").click();
    await namedTask(dashboard, scheduled.title).waitFor();
    await dashboard.getByRole("status").getByText("전체 1건 · 완료 0건 · 남은 할 일 1건", { exact: true }).waitFor();
    assert.equal(await dashboard.getByRole("progressbar", { name: "할 일 완료율" }).getAttribute("aria-valuenow"), "0");
    assert.equal(await namedTask(dashboard, "마감일만 지정").count(), 0);
    await taskView("테이블").click();
    assert.deepEqual(await tableLinks(), [scheduled.title]);
    await page.reload();
    await openFullWork();
    await dueHeader.and(page.locator('[aria-sort="descending"]')).waitFor();
    assert.equal(await taskSearch.inputValue(), "");
    assert.equal(await selectedValue(statusFilter), "open");
    assert.equal(await selectedValue(priorityFilter), "normal");
    await namedTask(taskTable, "마감일만 지정").waitFor();
    assert.equal(await namedTask(taskTable, "완료한 일정").count(), 0);
    await filters.getByRole("button", {name:"조건 초기화"}).click();
    await namedTask(taskTable, "완료한 일정").waitFor();

    const rowCount = await taskTable.locator("tr").count();
    await tableRow(scheduled.title).getByRole("button", { name: scheduled.title + " 속성 수정", exact: true }).click();
    const tableEdit = dialog("할 일 속성 수정");
    await tableEdit.waitFor();
    assert.equal(await page.locator('table[aria-label="할 일 테이블"] tr').count(), rowCount);
    await chooseDate(tableEdit.getByLabel("마감일"), "2032-04-02");
    await chooseOption(tableEdit.getByLabel("우선순위"), "high");
    await tableEdit.getByRole("button", { name: "변경 저장", exact: true }).click();
    await tableEdit.waitFor({ state: "hidden" });
    await tableRow(scheduled.title).getByText("2032-04-02", { exact: true }).waitFor();
    await chooseOption(priorityFilter, "high");
    await taskView("타임라인").click();
    await chooseMonth(monthButton(timeline), "2032-04");
    assert.equal(await timeline.locator('[data-timeline-marker="range"]').count(), 1);
    assert.equal(await namedTask(timeline, scheduled.title).getAttribute("href"), spanHref);
    assert.equal(await namedTask(timeline, "일정 없는 할 일").count(), 0);
    await filters.getByRole("button", {name:"조건 초기화"}).click();
    await chooseMonth(monthButton(timeline), "2032-03");

    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const name of ["칸반", "타임라인", "대시보드", "목록", "테이블"]) {
        await taskView(name).click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " page overflow " + width);
        if (name === "칸반") {
          const cards = taskArea.locator("[data-task-card]");
          assert.equal(await cards.count(), 6);
          assert.ok(await cards.evaluateAll(items => items.every(el => el.scrollWidth <= el.clientWidth)));
          await namedTask(taskArea, scheduled.title).waitFor();
          await taskArea.getByText("날짜 미정", { exact: true }).waitFor();
          await cards.filter({ hasText: "마감일만 지정" }).getByText(/마감 지남/).waitFor();
          await cards.filter({ hasText: "윤일에 추가한 업무" }).getByText(/오늘 마감/).waitFor();
        }
        if (name === "목록") {
          await taskArea.getByRole("listitem").filter({ hasText: "마감일만 지정" }).getByText(/마감 지남/).waitFor();
          await taskArea.getByRole("listitem").filter({ hasText: "윤일에 추가한 업무" }).getByText(/오늘 마감/).waitFor();
        }
        if (name === "테이블") {
          const pencil = tableRow(scheduled.title).getByRole("button", { name: scheduled.title + " 속성 수정" });
          assert.ok(await pencil.evaluate(el => {
            const region = el.closest('[role="region"]');
            const bounds = region.getBoundingClientRect();
            const button = el.getBoundingClientRect();
            return region.scrollLeft === 0 && button.left >= bounds.left && button.right <= bounds.right;
          }), "edit requires horizontal scrolling at " + width);
        }
        if (process.env.SCREENSHOT_DIR) {
          if (name === "목록" || name === "대시보드") {
            await page.evaluate(() => window.scrollTo(0, 0));
            await captureShell("workbench-" + name);
          }
          // Keep the sticky workspace header outside the full-panel capture.
          const height = Math.ceil((await taskArea.boundingBox()).height) + 160;
          if (height > 900) await page.setViewportSize({ width, height });
          await taskArea.evaluate(el => el.scrollIntoView({ block: "center" }));
          await taskArea.screenshot({ animations: "disabled", path: path.join(process.env.SCREENSHOT_DIR, name + "-" + width + ".png") });
          if (height > 900) await page.setViewportSize({ width, height: 900 });
        }
      }
    }

    await chooseOption(priorityFilter, "high");
    // Import is opt-in, sourced from a registered repository and isolated by workspace.
    const gitImport = dialog("Git 이슈 가져오기");
    const importToggle = button("Git 이슈 가져오기");
    assert.equal(await importToggle.count(), 0);
    scmConnected = true;
    const beforeImport = calls.length;
    await page.goto(origin + "/workspaces?space=personal");
    await openFullWork();
    await importToggle.waitFor();
    assert.ok(!calls.slice(beforeImport).some(({ path }) => path.includes("/scm/repos") || path.includes("/issue-import")));
    await importToggle.click();
    await gitImport.getByText("나의 공간", { exact: true }).waitFor();
    const repoPicker = gitImport.getByLabel("가져올 저장소", { exact: true });
    const reviewIssues = gitImport.getByRole("button", { name: "이슈 미리보기", exact: true });
    const commitIssues = gitImport.getByRole("button", { name: "선택한 이슈 가져오기", exact: true });
    const freshIssue = gitImport.getByRole("checkbox", { name: "#8 외부 추적 이슈", exact: true });
    await chooseOption(repoPicker, "42");
    await reviewIssues.click();
    await freshIssue.waitFor();
    assert.ok(await gitImport.getByRole("checkbox", { name: /이미 가져옴/ }).isDisabled());
    assert.ok(await commitIssues.isDisabled());
    await gitImport.getByText("외부 이슈 본문", { exact: true }).waitFor();
    await freshIssue.check();
    await gitImport.getByRole("button", { name: "다음 페이지", exact: true }).click();
    await gitImport.locator('[data-slot="empty"]').getByText("열린 이슈가 없어요.", { exact: true }).waitFor();
    await gitImport.getByRole("button", { name: "이전 페이지", exact: true }).click();
    await freshIssue.waitFor();
    assert.ok(await commitIssues.isDisabled());
    assert.equal(await freshIssue.isChecked(), false);
    await freshIssue.check();
    await commitIssues.click();
    await gitImport.getByRole("alert").getByText("미리보기 이후 원본 또는 연결이 바뀌었어요. 다시 미리보기 해 주세요.").waitFor();
    await freshIssue.waitFor({ state: "hidden" });
    deniedImport = true;
    await reviewIssues.click();
    await gitImport.getByRole("alert").getByText("이슈를 불러오지 못했어요. 저장소 접근 권한과 Git 연결을 확인해 주세요.").waitFor();
    deniedImport = false;
    await reviewIssues.click();
    await freshIssue.check();
    await commitIssues.click();
    await gitImport.getByRole("status").getByText("새 이슈 1건을 가져왔어요. 건너뜀 0건.").waitFor();
    await page.keyboard.press("Escape");
    await feed.getByRole("heading", { name: "외부 추적 이슈", exact: true }).waitFor();
    await importToggle.and(page.locator(":focus")).click();
    await chooseOption(repoPicker, "42");
    await reviewIssues.click();
    await freshIssue.check();
    await gitImport.getByRole("button", {name: "Git 이슈 가져오기 닫기"}).click();
    await button("협력 조직").click();
    await button("공간 전환: 협력 조직").waitFor();
    await openFullWork();
    await importToggle.waitFor();
    assert.equal(await importToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await freshIssue.count(), 0);
    await importToggle.click();
    await gitImport.getByText("협력 조직", { exact: true }).waitFor();
    assert.equal(await freshIssue.count(), 0);

    spaces.find(space => space.id === "partner").role = "guest";
    tasks.partner.push({ id: "guest-task", title: "게스트 열람", done: false, status: "open", priority: "normal",
      start_date: null, due_date: null, mine: true, visibility: "organization" });
    const beforeGuest = calls.length;
    await page.goto(origin + "/workspaces?space=partner");
    await openFullWork();
    await taskView("칸반").click();
    assert.ok(await button("게스트 열람 완료").isDisabled());
    assert.equal(await button("게스트 열람 속성 수정").count(), 0);
    await calendarToggle.click();
    await calendar.getByRole("button", { name: "오늘", exact: true }).waitFor();
    assert.equal(await calendar.getByRole("button", { name: "선택한 날짜에 할 일 작성", exact: true }).count(), 0);
    assert.equal(await calendar.getByRole("grid").getByRole("button", { name: /할 일 작성$/ }).count(), 0);
    await calendar.getByRole("button", { name: "날짜 미정 1건", exact: true }).click();
    await calendarLink("게스트 열람").waitFor();
    await taskView("테이블").click();
    await namedTask(taskTable, "게스트 열람").waitFor(); // Another space's high-priority filter did not carry over.
    assert.equal(await taskTable.getByRole("button", { name: "게스트 열람 속성 수정", exact: true }).count(), 0);
    await feed.getByRole("heading", { name: "받은 공동 목표", exact: true }).waitFor();
    assert.equal(await reports.count(), 0);
    assert.equal(await menu.getByRole("link", {name:"보고서"}).count(),0);
    assert.equal(await importToggle.count(), 0);
    assert.ok(!calls.slice(beforeGuest).some(({ path }) => path.includes("/reports")));
    await page.setViewportSize({ width: 1440, height: 900 });
    const guestInfoStart = calls.length;
    await button("조직 정보").click();
    await page.getByText("게스트는 조직 구성원 목록을 볼 수 없어요.").waitFor();
    await button("조직 탈퇴").waitFor();
    assert.equal(await button("구성원 초대").count(), 0);
    assert.ok(!calls.slice(guestInfoStart).some(({path}) => path.endsWith("/partner/members")));
    await button("업무 홈").click();
    await openFullWork();
    await feed.getByRole("heading", { name: "받은 공동 목표", exact: true }).waitFor();
    denyWork = true;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
    await feed.getByText("기록을 불러오지 못했어요.").waitFor();
    await button("할 일 다시 불러오기").waitFor();
    assert.equal(await taskArea.getByText("게스트 열람").count(), 0);
    assert.equal(await page.getByText("받은 공동 목표", { exact: true }).count(), 0);
    assert.deepEqual(await stats.locator("dd").allTextContents(), ["—", "—", "—", "—"]);
    assert.deepEqual(errors, []);
    console.log("Offline workspaces passed (unified navigation, journal calendar and creation, task list/board/calendar/table/timeline/dashboard, filters, sorting, responsive navigation, failed updates, legacy transfer, Git issue import, collaboration, space isolation, and organization management).");
  } finally {
    await browser.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
