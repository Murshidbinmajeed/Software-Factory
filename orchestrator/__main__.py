"""Entry point.

    python -m orchestrator ui                        the backend and its web page
    python -m orchestrator worker                    only the part that runs the workers (see compose.yaml)
    python -m orchestrator new <project> [--template software-team] [--workspace <folder>]
    python -m orchestrator org <project>             show the org chart
    python -m orchestrator run <project> "<goal>"    give the project team a goal and follow it
    python -m orchestrator export <project> <folder> write the team as Markdown files
    python -m orchestrator migration "<what changed>"   (developers) after editing db.py
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

from . import db, legacy, store, vault
from .locks import one_at_a_time
from .project import ProjectError, org_chart

FINAL = ("done", "failed", "stopped", "interrupted")


def _waiting(user: int, project: str, run: dict) -> list[tuple[str, int, dict]]:
    """What waits for the owner in this run and in the runs it asked for in other projects."""
    out = [(project, run["id"], p) for p in run["pending"]]
    for r in run["requests"]:
        if r["status"] in ("running", "waiting for you"):
            with db.read() as s:
                made = store.run_view(s, user, r["project"], r["run"])
            out += _waiting(user, r["project"], made)
    return out


def follow(user: int, project: str, goal: str) -> int:
    """Queue a goal, show what happens, and ask for approvals in the terminal."""
    from .runner import Runner

    with db.write() as s:
        run_id = store.submit_run(s, user, project, goal)
    # Does the work here, unless the web backend is running: then that does it.
    runner = Runner(only=run_id)
    runner.start()
    shown, note = 0, None
    try:
        while True:
            with db.read() as s:
                run = store.run_view(s, user, project, run_id)
            if run["note"] and run["note"] != note:
                note = run["note"]
                print(note)
            for e in run["events"][shown:]:
                if e["kind"] != "start":
                    who = f"{e['from']} -> {e['to']} " if e["from"] else ""
                    print(f"#{e['task']} {who}[{e['kind']}] {' '.join(e['text'].split())[:100]}", flush=True)
            shown = len(run["events"])
            if run["status"] in FINAL:
                break
            for where, number, p in _waiting(user, project, run):
                what = f"wants to ask the project {p['to_project']} for this" if p["to_project"] else "asks for your approval"
                print(f"\n===== {where}: {p['agent']} {what} =====\n{p['text']}\n")
                reply = ""
                while not reply:
                    reply = input("Type 'y' to approve, or type the changes you want: ").strip()
                yes = reply.lower() in ("y", "yes")
                with db.write() as s:
                    store.answer_approval(s, user, where, number, p["id"], yes, reply)
            time.sleep(0.5)
    finally:
        runner.shutdown()
    print(f"\nrun #{run_id} {run['status']}, {sum(c['calls'] for c in run['costs'])} agent calls, "
          f"${sum(c['cost'] for c in run['costs']):.2f}\nworkspace: {run['workspace']}\n")
    print(run["result"] or run["error"] or "")
    return 0 if run["status"] == "done" else 1


def work() -> int:
    """Work on queued runs until stopped. The web backend can then be a separate
    program, started with ORCHESTRATOR_WITH_RUNNER=no."""
    import signal
    import threading

    from .runner import Runner

    stop = threading.Event()
    for s in (signal.SIGTERM, signal.SIGINT):
        signal.signal(s, lambda *_: stop.set())
    runner = Runner()
    runner.start()
    print("working on queued runs   (Ctrl+C to stop)", flush=True)
    while not stop.wait(1):
        pass
    runner.shutdown()
    return 0


def main() -> int:
    # Worker text can hold characters the Windows console cannot show.
    sys.stdout.reconfigure(errors="replace")

    parser = argparse.ArgumentParser(prog="orchestrator")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("ui", help="start the backend and its web page")
    sub.add_parser("worker", help="only run the workers, for a backend that is started separately")
    p_new = sub.add_parser("new", help="create a project, optionally from a template")
    p_new.add_argument("project")
    p_new.add_argument("--template", help="a folder name under templates/")
    p_new.add_argument("--workspace", default="", help="an existing folder for the team to work in")
    p_org = sub.add_parser("org", help="show a project's org chart")
    p_org.add_argument("project")
    p_run = sub.add_parser("run", help="give a project team a goal")
    p_run.add_argument("project")
    p_run.add_argument("goal")
    p_export = sub.add_parser("export", help="write a project's team as Markdown files")
    p_export.add_argument("project")
    p_export.add_argument("folder")
    p_migration = sub.add_parser("migration", help="create a database migration after editing db.py")
    p_migration.add_argument("message")
    args = parser.parse_args()

    with one_at_a_time("setup"):  # several parts may be starting at once
        db.connect()
        with db.write() as s:
            for note in legacy.first_setup(s):
                print(note)
            vault.open_vault(s)
            user = store.local_user_id(s)
        try:
            with db.write() as s:
                sealed = store.seal_saved(s)
            if sealed:
                db.compact()
                print(f"encrypted {sealed} saved keys")
        except ProjectError as e:
            print(f"warning: {e}")

    try:
        if args.command == "ui":
            from .server import serve

            serve()
        elif args.command == "worker":
            return work()
        elif args.command == "new":
            with db.write() as s:
                store.create_project(s, user, args.project, args.template, args.workspace)
            print(f"created project {args.project}")
        elif args.command == "org":
            with db.read() as s:
                print(org_chart(store.runnable_project(s, store.project_row(s, user, args.project))))
        elif args.command == "export":
            with db.read() as s:
                files = store.export_team(s, user, args.project)
            for path, text in files.items():
                target = Path(args.folder) / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(text, encoding="utf-8")
            print(f"wrote {len(files)} files to {Path(args.folder) / args.project}")
        elif args.command == "migration":
            db.new_migration(args.message)
        else:
            return follow(user, args.project, args.goal)
    except ProjectError as e:
        print(f"stopped: {e}")
        return 1
    except KeyboardInterrupt:
        print("\nstopped")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
