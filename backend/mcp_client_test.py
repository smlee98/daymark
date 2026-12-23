"""MCP 종단 테스트: streamable HTTP 클라이언트로 /mcp 접속 → 인증/툴 호출 검증."""

import argparse
import asyncio
from getpass import getpass

from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client


def show(label, result):
    print(f"[{label}] isError={result.isError}")


async def run_good(url, token, *, write):
    headers = {"Authorization": f"Bearer {token}"}
    async with streamablehttp_client(url, headers=headers) as (read, write_stream, *_):
        async with ClientSession(read, write_stream) as s:
            await s.initialize()
            tools = await s.list_tools()
            print("TOOLS:", sorted(t.name for t in tools.tools))

            show("whoami", await s.call_tool("whoami", {}))
            if write:
                show("create_issue", await s.call_tool("create_issue", {"title": "MCP로 생성한 이슈", "priority": "high"}))
                show("list_issues", await s.call_tool("list_issues", {"status": "open"}))
                show("add_work_summary", await s.call_tool("add_work_summary", {"summary": "MCP 연동 테스트 수행", "title": "MCP"}))
                show("set_goal", await s.call_tool("set_goal", {"title": "MCP 안정화"}))
            show("get_work_status", await s.call_tool("get_work_status", {}))


async def run_bad(url):
    async with streamablehttp_client(url, headers={"Authorization": "Bearer invalid-test-token"}) as (read, write, *_):
        async with ClientSession(read, write) as s:
            await s.initialize()
            show("whoami(bad-token)", await s.call_tool("whoami", {}))


async def main():
    parser = argparse.ArgumentParser(description="로컬 MCP 연동 검사")
    parser.add_argument("--port", type=int, default=14800, help="로컬 API 포트 (기본: 14800)")
    parser.add_argument("--write", action="store_true", help="테스트 계정에 이슈, 업무 요약, 목표를 생성합니다.")
    args = parser.parse_args()
    token = getpass("테스트 계정 MCP 토큰: ").strip()
    if not token:
        parser.error("토큰이 필요합니다.")
    url = f"http://localhost:{args.port}/mcp"
    await run_good(url, token, write=args.write)
    print("--- 잘못된 토큰 ---")
    await run_bad(url)


if __name__ == "__main__":
    asyncio.run(main())
