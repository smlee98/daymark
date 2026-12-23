# <img src="./frontend/app/icon.svg" width="36" height="36" alt=""> Daymark

[한국어](README.md) · English

**Plan today's work, then turn what you finished into a work log.** Daymark is a web app for managing tasks, schedules, issues, and goals across personal and team workspaces.

Daymark grew from an internal work logging tool. It was redesigned so it can be installed without depending on one organization's authentication or external systems. This README covers running it locally from source. There is no public hosted instance.

**August 2026–present** · Solo project covering interface design, frontend, API, database, and testing.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="guide/preview/daymark-dark.png">
  <img src="guide/preview/daymark-home.png" alt="Daymark home screen with today’s tasks, deadlines, open issues and goals">
</picture>

[Mobile layout](guide/preview/overview-360.png) · [Workspace search in motion](guide/preview/daymark-search.gif) · [Search results](guide/preview/dark-search-1440.png) — all previews use synthetic data.

<details>
<summary>Explore the board, calendar and project views</summary>

![Tasks grouped by status](guide/preview/kanban.png)

![Monthly calendar with multi-day tasks](guide/preview/schedule.png)

![Project progress and recent activity](guide/preview/project.png)

</details>

## What you can do

- **Plan your day:** Check tasks, deadlines, and open issues on the home screen. Review your schedule in month, week, or day view.
- **Keep records and organize projects:** Start a linked work-log draft from a completed task or resolved issue. Group related work into projects.
- **Use personal and organization workspaces:** Keep records in your own space, or share and collaborate in an organization space according to your membership role. Generate basic workspace reports.
- **Enable integrations as needed:** Choose Google or GitHub sign-in, GitLab or GitHub issue imports, MCP tools, or LLM-assisted reporting. Basic sign-in and work logging do not require an external account.

More (in Korean): [User guide](guide/03-user-guide.md) · [Home and workspaces](guide/08-workspaces.md) · [Daymark brand assets](guide/brand/README.md)

## Architecture and design

```mermaid
flowchart LR
    Browser["Browser"] --> Web["Next.js 16 · TypeScript"]
    Web -->|"/api/*"| API["FastAPI · Python 3.12"]
    API -->|"SQLAlchemy · asyncpg"| DB[("PostgreSQL 16")]
```

[Workspace ER diagram](guide/11-data-model.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

- **Workspaces define access boundaries.** The API checks membership roles and record access. Composite foreign keys keep related work and membership records within the same workspace. [Workspace model](backend/app/models/workspace.py) · [Work item constraints](backend/app/models/space_work.py)
- **Existing users migrate instead of signing up again.** Alembic updates the schema. Users can switch from legacy PIN sign-in to a username and password without changing account IDs or breaking links to their records. [Account migration and recovery](guide/07-accounts.md)
- **The web app calls the API on the same origin.** Next.js proxies `/api/*` to FastAPI. The UI uses the App Router, feature modules, Tailwind CSS, and shadcn/ui. [Frontend structure](guide/10-frontend.md)

## Run locally

**New installations only:** Install Docker Compose and Python 3.12, then run these commands from the repository root:

```sh
python3 deploy/init_env.py compose
docker compose config --quiet
docker compose up --build -d
```

1. Open [web setup](http://localhost:14500/setup) and use the `SETUP_TOKEN` from the newly generated root `.env` to create the first administrator.
2. Check [API health](http://localhost:14800/health) to verify the database connection. The Compose backend runs database migrations at startup.
3. Clear only `SETUP_TOKEN` after setup, then apply the change the next time you start the stack. Preserve `APP_SECRET` and keep the environment file private.

On Windows, use `py -3.12` in place of `python3` if you use the Python Launcher. To run without Docker, prepare a dedicated PostgreSQL cluster and `dev.cmd` by following the [Windows setup guide](guide/01-install.md#windows-로컬-개발-docker-없이). The two modes share the default API port. For an existing installation, keep its environment file and consult the [backup and restore guide](guide/05-deploy.md#업데이트-전-백업과-격리-복원) before updating.

## Tests and documentation

- **Frontend:** [Architecture check, lint, type check, and build](guide/10-frontend.md#검사), [dashboard browser test](frontend/tests/home-dashboard.cjs)
- **Backend and integrations:** [API tests against an isolated database and browser integration checks](guide/06-integrations.md). Do not point tests at a development or production database.
- **Operations:** [MCP setup](guide/02-mcp-connect.md) · [Administrator guide](guide/04-admin-guide.md) · [Installation, release, and recovery checklist](guide/09-release-checklist.md)

| Path | Purpose |
| --- | --- |
| [`frontend/`](frontend/) | Next.js web app and browser tests |
| [`backend/`](backend/) | FastAPI, MCP server, Alembic, and API tests |
| [`deploy/`](deploy/) | Environment file generator and container operations |
| [`guide/`](guide/) | Installation, usage, and operations guides |
