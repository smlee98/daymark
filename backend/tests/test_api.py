"""핵심 동작 통합 테스트 (인증/CRUD/권한/페이지네이션/감사 로그)."""

from tests.conftest import auth, login, random_pin, register, uniq


# ---------------- 인증 ----------------
async def test_register_login_me(client):
    name = uniq()
    r = await register(client, name, "123456")
    assert len(r["token"]) == 8 and r["role"] == "user"

    jwt = await login(client, r["token"], "123456")
    me = (await client.get("/api/me", headers=auth(jwt))).json()
    assert me["name"] == name and me["role"] == "user"


async def test_wrong_pin_401(client):
    name = uniq()
    await register(client, name, "123456")
    res = await client.post("/api/auth/login", json={"identifier": name, "pin": "999999"})
    assert res.status_code == 401


async def test_duplicate_name_disambiguation(client):
    name = uniq("동명")
    r1 = await register(client, name, "111111")
    r2 = await register(client, name, "111111")
    assert r1["display_name"] == name
    assert r2["display_name"] == f"{name}#2"
    # 같은 이름+PIN → 모호 → 409, 토큰으로는 로그인 가능
    amb = await client.post("/api/auth/login", json={"identifier": name, "pin": "111111"})
    assert amb.status_code == 409
    ok = await client.post("/api/auth/login", json={"identifier": r1["token"], "pin": "111111"})
    assert ok.status_code == 200


async def test_change_pin(client):
    name = uniq()
    pin = random_pin()
    new_pin = f"{(int(pin) - 100_000 + 1) % 900_000 + 100_000:06d}"
    r = await register(client, name, pin)
    jwt = await login(client, r["token"], pin)
    bad = await client.post("/api/auth/change-pin", json={"old_pin": new_pin, "new_pin": new_pin}, headers=auth(jwt))
    assert bad.status_code == 400
    good = await client.post("/api/auth/change-pin", json={"old_pin": pin, "new_pin": new_pin}, headers=auth(jwt))
    assert good.status_code == 200
    assert (await client.post("/api/auth/login", json={"identifier": r["token"], "pin": new_pin})).status_code == 200
    assert (await client.post("/api/auth/login", json={"identifier": r["token"], "pin": pin})).status_code == 401


async def test_token_rotation_preserves_account_and_retires_old_login_token(client):
    pin = random_pin()
    old_token = (await register(client, uniq(), pin))["token"]
    headers = auth(await login(client, old_token, pin))
    before = (await client.get("/api/me", headers=headers)).json()

    (await client.put("/api/me/mcp-preference", headers=headers, json={"enabled": True})).raise_for_status()
    rotated = await client.post("/api/auth/rotate-token", headers=headers)
    assert rotated.status_code == 200
    new_token = rotated.json()["token"]
    assert new_token != old_token
    assert new_token == (await client.get("/api/me/token", headers=headers)).json()["token"]
    assert (await client.post("/api/auth/login", json={"identifier": old_token, "pin": pin})).status_code == 401

    after = (await client.get("/api/me", headers=auth(await login(client, new_token, pin)))).json()
    assert after["id"] == before["id"]


# ---------------- 업무 CRUD / 격리 ----------------
async def test_summary_crud_and_isolation(client):
    a = await register(client, uniq(), "123456")
    b = await register(client, uniq(), "123456")
    ja = await login(client, a["token"], "123456")
    jb = await login(client, b["token"], "123456")

    created = (await client.post("/api/summaries", json={"summary": "A의 업무"}, headers=auth(ja))).json()
    assert created["summary"] == "A의 업무"

    # A 본인은 보임
    mine = (await client.get("/api/summaries", headers=auth(ja))).json()
    assert any(s["id"] == created["id"] for s in mine["items"])

    # B는 못 봄 + 직접 조회 404
    other = (await client.get("/api/summaries", headers=auth(jb))).json()
    assert all(s["id"] != created["id"] for s in other["items"])
    assert (await client.get(f"/api/summaries/{created['id']}", headers=auth(jb))).status_code == 404


async def test_issue_resolve(client):
    u = await register(client, uniq(), "123456")
    j = await login(client, u["token"], "123456")
    iss = (await client.post("/api/issues", json={"title": "버그", "priority": "high"}, headers=auth(j))).json()
    assert iss["status"] == "open"
    res = (await client.post(f"/api/issues/{iss['id']}/resolve", json={"resolution": "수정함"}, headers=auth(j))).json()
    assert res["status"] == "resolved" and res["resolved_at"] is not None


async def test_goal_complete(client):
    u = await register(client, uniq(), "123456")
    j = await login(client, u["token"], "123456")
    g = (await client.post("/api/goals", json={"title": "목표"}, headers=auth(j))).json()
    done = (await client.post(f"/api/goals/{g['id']}/complete", headers=auth(j))).json()
    assert done["status"] == "achieved" and done["achieved_at"] is not None


async def test_summary_share_revocation_removes_recipient_access(client):
    owner, _ = await _create_member(client)
    recipient, recipient_info = await _create_member(client)
    created = await client.post("/api/summaries", json={"summary": "공유할 업무"}, headers=owner)
    assert created.status_code == 201
    item_id = created.json()["id"]
    share = await client.post(
        "/api/shares",
        json={"kind": "summary", "item_id": item_id, "recipient_id": recipient_info["id"]},
        headers=owner,
    )
    assert share.status_code == 200
    [share_id] = [row["share_id"] for row in share.json() if row["user_id"] == recipient_info["id"]]

    read = await client.get("/api/shares/received", params={"kind": "summary"}, headers=recipient)
    assert read.status_code == 200
    assert [row["id"] for row in read.json()] == [item_id]
    assert (await client.delete(f"/api/shares/{share_id}", headers=recipient)).status_code == 404
    assert (await client.delete(f"/api/shares/{share_id}", headers=owner)).status_code == 204
    assert (await client.get("/api/shares/received", params={"kind": "summary"}, headers=recipient)).json() == []
    assert (await client.get(f"/api/summaries/{item_id}", headers=owner)).status_code == 200


async def test_shared_issue_resolution_records_actor_and_notifies_owner(client):
    owner, _ = await _create_member(client)
    recipient, recipient_info = await _create_member(client)
    created = await client.post("/api/issues", json={"title": "공유 이슈"}, headers=owner)
    assert created.status_code == 201
    item_id = created.json()["id"]
    shared = await client.post(
        "/api/shares",
        json={"kind": "issue", "item_id": item_id, "recipient_id": recipient_info["id"]},
        headers=owner,
    )
    assert shared.status_code == 200
    assert (await client.put(f"/api/issues/{item_id}", json={"title": "변경"}, headers=recipient)).status_code == 404
    resolved = await client.post(f"/api/issues/{item_id}/resolve", json={"resolution": "함께 수정"}, headers=recipient)
    assert resolved.status_code == 200

    saved_page = await client.get("/api/issues", headers=owner)
    assert saved_page.status_code == 200
    [saved] = [row for row in saved_page.json()["items"] if row["id"] == item_id]
    assert (saved["status"], saved["resolution"], saved["resolved_by_name"]) == (
        "resolved", "함께 수정", recipient_info["name"],
    )
    page = await client.get("/api/me/notifications", params={"type": "share_resolved"}, headers=owner)
    assert page.status_code == 200
    [notification] = page.json()["items"]
    assert notification["type"] == "share_resolved" and "함께 수정" in notification["body"]


async def _create_member(client):
    pin = random_pin()
    result = await register(client, uniq(), pin)
    headers = auth(await login(client, result["token"], pin))
    me = await client.get("/api/me", headers=headers)
    assert me.status_code == 200
    return headers, me.json()


async def test_pagination(client):
    u = await register(client, uniq(), "123456")
    j = await login(client, u["token"], "123456")
    for i in range(3):
        await client.post("/api/summaries", json={"summary": f"항목{i}"}, headers=auth(j))
    p1 = (await client.get("/api/summaries?limit=2", headers=auth(j))).json()
    assert len(p1["items"]) == 2 and p1["next_cursor"]
    p2 = (await client.get(f"/api/summaries?limit=2&cursor={p1['next_cursor']}", headers=auth(j))).json()
    assert len(p2["items"]) == 1
    ids = {s["id"] for s in p1["items"]} | {s["id"] for s in p2["items"]}
    assert len(ids) == 3


# ---------------- 권한 / 감사 ----------------
async def test_admin_requires_admin(client):
    u = await register(client, uniq(), "123456")
    j = await login(client, u["token"], "123456")
    assert (await client.get("/api/admin/users", headers=auth(j))).status_code == 403


async def test_admin_and_audit(client, root_headers):
    me = (await client.get("/api/me", headers=root_headers)).json()
    users = await client.get("/api/admin/users", headers=root_headers)
    assert users.status_code == 200
    assert any(row["id"] == me["id"] for row in users.json())
    audit = (await client.get("/api/admin/audit?limit=50", headers=root_headers)).json()
    assert any(row["action"] == "login.success" and row["actor_name"] == me["name"] for row in audit["items"])
