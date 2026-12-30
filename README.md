# Orchestrator

A platform for building teams of AI workers that work together like a company.
You create workers, arrange them in an org chart, and give the team a goal. The
head of the team splits the work up, the others do it, and the results come back
to you. It is made mainly for software teams, but works for any kind of project.

![A run: the director asks another project for work, and waits for approval](docs/screenshots/run.png)

| The team | Adding a specialised team |
|---|---|
| ![Org chart and worker settings](docs/screenshots/team.png) | ![Add a team](docs/screenshots/add-team.png) |

The screenshots show demo data.

## What it can do

- **Workers:** each has a role, a manager, its own tools and, if you like, its own model.
- **Specialised teams:** add a ready-made frontend, backend, database, AI/ML/RAG or
  DevOps team to a project, or save your own team for reuse.
- **Linked projects:** let one project ask another a question, or ask it to do work.
  Work requests wait for your approval unless you switch that off.
- **Runs:** tasks run in parallel, with a queue, stop, resume, live updates, a task
  board and costs. Runs can be resumed after a restart.
- **Approvals:** hold a worker's results until you approve them or ask for changes.
- **Agent programs:** Claude Code, OpenAI Codex or opencode, per project or per worker.
- **MCP servers:** give workers outside tools, such as a browser or GitHub.
- **Library:** build workers and teams once, apart from any project, on the Library tab. Add
  them to a project when it needs them, such as a research team first and a software team
  later. Each project gets its own copy.
- **Skills:** import the SKILL.md instructions you use with Claude Code, or write your own,
  and give them to single workers.

## Requirements

- [uv](https://docs.astral.sh/uv/), which also gets the right Python (3.13) and libraries
- [Claude Code](https://code.claude.com/docs), installed and logged in. The adapters for
  Codex (untested) and opencode (partly tested) need those programs instead.
- Node.js 20.19+ or 22.12+, only if you want to change the web page

## Start

```
uv run python -m orchestrator ui
```

The first time, this also installs the libraries, in `.venv/`.

Then open http://127.0.0.1:8765. The API documentation is at http://127.0.0.1:8765/docs.

1. Choose **New project** and pick a team, such as `software-team`.
2. On the **Team** tab, change the workers if you like, and set a budget per run.
3. On the **Runs** tab, write a goal and choose **Run**.

Start with a small goal: every worker's turn is a paid call to its agent program, or
counts toward your plan.

## Command line

```
uv run python -m orchestrator new <project> --template software-team
uv run python -m orchestrator org <project>
uv run python -m orchestrator run <project> "<goal>"
uv run python -m orchestrator export <project> <folder>
```

## Run in containers

The platform is split into three containers. The workers then cannot reach the files on
your computer.

| Container | What it does | Has access to |
|---|---|---|
| `web` | The page; the only one you can reach | nothing else but `api` |
| `api` | The backend: projects, workers, runs, settings | the data volume |
| `worker` | Runs the teams, with Claude Code, Node.js and git | the data volume, Claude's login, the internet |

`api` and `worker` talk only through the database. `worker` is on a network of its own, so
that an agent cannot reach `api` and, for example, approve its own work.

1. Copy `.env.example` to `.env` and fill it in. `claude setup-token` creates the login.
2. If the platform also runs outside containers, stop that first, or set another
   `ORCHESTRATOR_PORT` in `.env`.
3. Build and start. Use the same command after every change:

With **Podman on Windows** (tested):

```
podman compose -f compose.podman-windows.yaml up -d --build --force-recreate
```

With **Docker** (not tested):

```
docker compose up -d --build
```

Then open http://127.0.0.1:8765. For the commands below, Podman on Windows also needs
`-f compose.podman-windows.yaml` after `compose`.

| To | Command |
|---|---|
| Update one part only | `podman compose up -d --build --force-recreate --no-deps api` |
| See messages of one part | `podman compose logs worker` |
| Stop everything, keep the data | `podman compose down` |
| Copy the teams' files out | `podman cp orchestrator_worker_1:/data/projects .` |

- Replacing `web` or `api` does not disturb runs in progress. Replacing `worker` interrupts
  them; you can resume them on the page.
- Projects and the database are kept in a volume. It starts empty and does not see the
  projects you have outside the containers. `down -v` deletes it.
- There is no login. Keep `127.0.0.1` in the compose files, or others on your network could
  use the page.
- Claude Code's sandbox hides its login from the commands workers run. In it, commands
  cannot change `package.json` and similar files, so `npm install` of new packages does not
  work, and empty files with such names can appear in the workspace. For teams that need
  npm, run the platform directly.
- If Podman stops on the login of another registry (such as gcloud), give it an empty
  login file first, in PowerShell:

```
Set-Content -Encoding ascii "$env:TEMP\no-logins.json" '{"auths":{}}'
$env:REGISTRY_AUTH_FILE = "$env:TEMP\no-logins.json"
```

## Settings

All are optional environment variables.

| Name                             | What it sets                                              | Default                               |
| -------------------------------- | --------------------------------------------------------- | ------------------------------------- |
| `ORCHESTRATOR_HOME`              | Where data and projects are kept                          | this folder                           |
| `ORCHESTRATOR_PORT`              | Port of the web page                                      | `8765`                                |
| `ORCHESTRATOR_MAX_PARALLEL_RUNS` | Runs that may work at the same time                       | `2`                                   |
| `ORCHESTRATOR_DATABASE_URL`      | Database address (tested with SQLite only)                | SQLite file in `data/`                |
| `ORCHESTRATOR_MASTER_KEY`        | Key that encrypts saved keys                              | kept in the system's credential store |
| `ORCHESTRATOR_PASS_ENV`          | Names of extra environment variables that workers may see | none                                  |

## Security

- Keys for MCP servers are saved encrypted and are not given to the workers. Known keys
  are filtered out of what workers send and report.
- Software the teams build must read its keys from environment variables. You set the real
  values yourself, in a `.env` file. Changed files are checked for keys after each run.
- **Workers are not isolated from each other or from the platform.** Started directly, a
  worker that may run commands (Bash) runs them as you, and can reach other files on your
  computer. In a container it can reach only what is in there, but that still includes the
  other projects, the database and the platform's own keys. Allow only the commands it needs.
- There is no login. The page is only reachable from your own computer.

## Folders

| Folder          | Contents                                         |
| --------------- | ------------------------------------------------ |
| `orchestrator/` | The backend, and the built web page in `static/` |
| `ui/`           | Source of the web page (React, shadcn/ui)        |
| `templates/`    | Ready-made projects                              |
| `teams/`        | Ready-made specialised teams                     |
| `docker/`       | Web server settings for the `web` container      |
| `tests/`        | Automated tests                                  |
| `data/`         | The database (created at the first start)        |
| `projects/`     | The files each team makes                        |

## Development

```
uv run pytest
```

The tests use a stand-in for the agent program, so they cost nothing. To rebuild the web
page after changing `ui/`:

```
cd ui
npm install
npm run build
```

## License

Copyright (c) 2026 Murshid. All rights reserved.

No permission is granted to copy, modify, distribute, or use this
code or content without prior written permission from the author.
