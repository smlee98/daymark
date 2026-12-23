"""Create a new installation's environment. No dependencies or server access."""

import argparse
import os
from pathlib import Path
import secrets


def create(mode: str) -> Path:
    deploy = Path(__file__).resolve().parent
    root = deploy.parent
    template = deploy / ".env.prod.example" if mode == "prod" else root / ".env.example"
    target = {"windows": root / "backend", "compose": root, "prod": deploy}[mode] / ".env"
    password = secrets.token_urlsafe(36)
    host = "127.0.0.1" if mode == "windows" else "db"
    values = {
        "APP_SECRET": secrets.token_urlsafe(48),
        "SETUP_TOKEN": secrets.token_urlsafe(48),
        "POSTGRES_PASSWORD": password,
        "DATABASE_URL": f"postgresql+asyncpg://workmgr:{password}@{host}:5432/work_manager",
    }
    if mode == "windows":
        values.update(PUBLIC_BASE_URL="http://127.0.0.1:3000", PUBLIC_API_URL="http://127.0.0.1:14800",
                      FRONTEND_PORT="3000", POSTGRES_PORT="5432", BACKEND_INTERNAL_URL="http://127.0.0.1:14800")
    lines = []
    for line in template.read_text(encoding="utf-8-sig").splitlines():
        key = line.partition("=")[0]
        if key in values:
            line = f"{key}={values.pop(key)}"
        lines.append(line)
    if values:
        raise SystemExit("Missing template keys: " + ", ".join(values))
    if mode == "windows":
        lines.extend(["MCP_GUIDE_FILE=mcp_guide.txt", "MCP_GIT_GUIDE_FILE=mcp_guide_git.txt"])
    with open(target, "x", encoding="utf-8", newline="\n",
                     opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
        output.write("\n".join(lines) + "\n")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("windows", "compose", "prod"))
    args = parser.parse_args()
    try:
        print("Created:", create(args.mode))
    except FileExistsError:
        raise SystemExit("Existing .env preserved; review it instead of regenerating.") from None
    print("Read SETUP_TOKEN locally for /setup. Keep .env private and back it up securely.")
