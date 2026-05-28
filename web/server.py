from __future__ import annotations

import json
import mimetypes
import re
import threading
import time
import uuid
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import sys

PROJECT_ROOT = Path(__file__).resolve().parents[1]
STATIC_ROOT = Path(__file__).resolve().parent / "static"
WORKFLOW_PATH = PROJECT_ROOT / "workflow.json"
DATA_DIR = PROJECT_ROOT / "data"
PROJECTS_DIR = DATA_DIR / "projects"
HISTORY_PATH = DATA_DIR / "history.json"
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

from run_workflow import check_environment, preview_arrangement, run_single_line, run_workflow  # noqa: E402


state_lock = threading.Lock()
state = {
    "running": False,
    "started_at": None,
    "finished_at": None,
    "status": "idle",
    "logs": [],
    "result": None,
    "error": None,
    "line_status": {},
}
cancel_event = threading.Event()


def push_log(message: str) -> None:
    with state_lock:
        state["logs"].append(message)
        state["logs"] = state["logs"][-500:]


def read_json_body(handler: SimpleHTTPRequestHandler) -> dict:
    length = int(handler.headers.get("Content-Length", "0"))
    if length <= 0:
        return {}
    raw = handler.rfile.read(length)
    return json.loads(raw.decode("utf-8"))


def write_json(handler: SimpleHTTPRequestHandler, data: dict, status: int = 200) -> None:
    payload = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(payload)))
    handler.end_headers()
    handler.wfile.write(payload)


def write_file(handler: SimpleHTTPRequestHandler, path: Path) -> None:
    resolved = path.resolve()
    root = PROJECT_ROOT.resolve()
    try:
        resolved.relative_to(root)
    except ValueError:
        write_json(handler, {"error": "File not found"}, HTTPStatus.NOT_FOUND)
        return
    if not resolved.exists() or not resolved.is_file():
        write_json(handler, {"error": "File not found"}, HTTPStatus.NOT_FOUND)
        return
    mime = mimetypes.guess_type(str(resolved))[0] or "application/octet-stream"
    payload = resolved.read_bytes()
    handler.send_response(200)
    handler.send_header("Content-Type", mime)
    handler.send_header("Content-Length", str(len(payload)))
    handler.end_headers()
    handler.wfile.write(payload)


def ensure_data_dirs() -> None:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    if not HISTORY_PATH.exists():
        HISTORY_PATH.write_text("[]\n", encoding="utf-8")


def project_slug(name: str) -> str:
    slug = re.sub(r"[^\w\-.()\u4e00-\u9fff]+", "-", name.strip(), flags=re.UNICODE).strip("-")
    return slug or "untitled"


def append_history(entry: dict) -> None:
    ensure_data_dirs()
    try:
        history = json.loads(HISTORY_PATH.read_text(encoding="utf-8"))
        if not isinstance(history, list):
            history = []
    except Exception:
        history = []
    history.insert(0, entry)
    HISTORY_PATH.write_text(json.dumps(history[:100], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def save_workflow_snapshot(config: dict) -> None:
    with WORKFLOW_PATH.open("w", encoding="utf-8") as f:
        json.dump(config, f, ensure_ascii=False, indent=2)
        f.write("\n")


def set_line_status(index: int, status: str, detail: str | None = None) -> None:
    with state_lock:
        state["line_status"][str(index)] = {"status": status, "detail": detail, "updated_at": time.time()}


def workflow_worker(config: dict) -> None:
    cancel_event.clear()
    run_id = uuid.uuid4().hex[:12]
    with state_lock:
        state.update(
            {
                "running": True,
                "started_at": time.time(),
                "finished_at": None,
                "status": "running",
                "logs": [],
                "result": None,
                "error": None,
                "line_status": {},
            }
        )

    try:
        result = run_workflow(
            WORKFLOW_PATH,
            log=push_log,
            cancel_event=cancel_event,
            config_override=config,
            on_line_status=set_line_status,
        )
        save_workflow_snapshot(config)
        with state_lock:
            state.update({"running": False, "finished_at": time.time(), "status": "completed", "result": result})
        append_history(
            {
                "id": run_id,
                "type": "full",
                "project": config.get("name", "mimo-dialogue-workflow"),
                "status": "completed",
                "finished_at": time.time(),
                "result": result,
            }
        )
    except Exception as exc:
        with state_lock:
            state.update(
                {
                    "running": False,
                    "finished_at": time.time(),
                    "status": "failed",
                    "error": str(exc),
                }
            )
        push_log(f"[Error] {exc}")
        append_history(
            {
                "id": run_id,
                "type": "full",
                "project": config.get("name", "mimo-dialogue-workflow"),
                "status": "failed",
                "finished_at": time.time(),
                "error": str(exc),
            }
        )


def line_worker(config: dict, line_index: int) -> None:
    cancel_event.clear()
    run_id = uuid.uuid4().hex[:12]
    with state_lock:
        state.update(
            {
                "running": True,
                "started_at": time.time(),
                "finished_at": None,
                "status": f"line {line_index} running",
                "logs": [],
                "result": None,
                "error": None,
            }
        )
    set_line_status(line_index, "running", None)

    try:
        result = run_single_line(config, line_index, log=push_log, cancel_event=cancel_event)
        set_line_status(line_index, "completed", result["segment"])
        with state_lock:
            state.update({"running": False, "finished_at": time.time(), "status": "completed", "result": result})
        append_history(
            {
                "id": run_id,
                "type": "line",
                "line_index": line_index,
                "project": config.get("name", "mimo-dialogue-workflow"),
                "status": "completed",
                "finished_at": time.time(),
                "result": result,
            }
        )
    except Exception as exc:
        set_line_status(line_index, "failed", str(exc))
        with state_lock:
            state.update({"running": False, "finished_at": time.time(), "status": "failed", "error": str(exc)})
        push_log(f"[Error] {exc}")
        append_history(
            {
                "id": run_id,
                "type": "line",
                "line_index": line_index,
                "project": config.get("name", "mimo-dialogue-workflow"),
                "status": "failed",
                "finished_at": time.time(),
                "error": str(exc),
            }
        )


def preview_worker(config: dict) -> None:
    cancel_event.clear()
    run_id = uuid.uuid4().hex[:12]
    with state_lock:
        state.update(
            {
                "running": True,
                "started_at": time.time(),
                "finished_at": None,
                "status": "preview running",
                "logs": [],
                "result": None,
                "error": None,
            }
        )

    try:
        result = preview_arrangement(config, log=push_log)
        with state_lock:
            state.update({"running": False, "finished_at": time.time(), "status": "preview completed", "result": result})
        append_history(
            {
                "id": run_id,
                "type": "preview",
                "project": config.get("name", "mimo-dialogue-workflow"),
                "status": "completed",
                "finished_at": time.time(),
                "result": result,
            }
        )
    except Exception as exc:
        with state_lock:
            state.update({"running": False, "finished_at": time.time(), "status": "failed", "error": str(exc)})
        push_log(f"[Error] {exc}")
        append_history(
            {
                "id": run_id,
                "type": "preview",
                "project": config.get("name", "mimo-dialogue-workflow"),
                "status": "failed",
                "finished_at": time.time(),
                "error": str(exc),
            }
        )


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        parsed = urlparse(path)
        rel = parsed.path.lstrip("/") or "index.html"
        return str(STATIC_ROOT / rel)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/workflow":
            with WORKFLOW_PATH.open("r", encoding="utf-8") as f:
                write_json(self, json.load(f))
            return
        if parsed.path == "/api/health":
            write_json(self, check_environment())
            return
        if parsed.path == "/api/projects":
            ensure_data_dirs()
            projects = []
            for path in sorted(PROJECTS_DIR.glob("*.json")):
                try:
                    data = json.loads(path.read_text(encoding="utf-8"))
                except Exception:
                    data = {}
                projects.append({"id": path.stem, "name": data.get("name", path.stem), "path": str(path)})
            write_json(self, {"projects": projects})
            return
        if parsed.path == "/api/history":
            ensure_data_dirs()
            write_json(self, {"history": json.loads(HISTORY_PATH.read_text(encoding="utf-8"))})
            return
        if parsed.path == "/api/status":
            with state_lock:
                write_json(self, dict(state))
            return
        if parsed.path == "/media":
            query = parse_qs(parsed.query)
            raw_path = unquote((query.get("path") or [""])[0])
            write_file(self, Path(raw_path))
            return
        return super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/workflow":
            data = read_json_body(self)
            save_workflow_snapshot(data)
            write_json(self, {"ok": True})
            return

        if parsed.path == "/api/projects":
            ensure_data_dirs()
            data = read_json_body(self)
            slug = project_slug(str(data.get("name") or "untitled"))
            project_path = PROJECTS_DIR / f"{slug}.json"
            project_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            write_json(self, {"ok": True, "id": slug, "path": str(project_path)})
            return

        if parsed.path == "/api/run":
            data = read_json_body(self) or json.loads(WORKFLOW_PATH.read_text(encoding="utf-8"))
            with state_lock:
                if state["running"]:
                    write_json(self, {"ok": False, "error": "Workflow is already running."}, HTTPStatus.CONFLICT)
                    return
            thread = threading.Thread(target=workflow_worker, args=(data,), daemon=True)
            thread.start()
            write_json(self, {"ok": True})
            return

        if parsed.path == "/api/run-line":
            body = read_json_body(self)
            data = body.get("workflow") or json.loads(WORKFLOW_PATH.read_text(encoding="utf-8"))
            line_index = int(body.get("line_index", 1))
            with state_lock:
                if state["running"]:
                    write_json(self, {"ok": False, "error": "Workflow is already running."}, HTTPStatus.CONFLICT)
                    return
            thread = threading.Thread(target=line_worker, args=(data, line_index), daemon=True)
            thread.start()
            write_json(self, {"ok": True})
            return

        if parsed.path == "/api/preview":
            data = read_json_body(self) or json.loads(WORKFLOW_PATH.read_text(encoding="utf-8"))
            with state_lock:
                if state["running"]:
                    write_json(self, {"ok": False, "error": "Workflow is already running."}, HTTPStatus.CONFLICT)
                    return
            thread = threading.Thread(target=preview_worker, args=(data,), daemon=True)
            thread.start()
            write_json(self, {"ok": True})
            return

        if parsed.path == "/api/retry-failed":
            body = read_json_body(self)
            data = body.get("workflow") or json.loads(WORKFLOW_PATH.read_text(encoding="utf-8"))
            with state_lock:
                failed = [int(k) for k, v in state.get("line_status", {}).items() if v.get("status") == "failed"]
                if state["running"]:
                    write_json(self, {"ok": False, "error": "Workflow is already running."}, HTTPStatus.CONFLICT)
                    return
            if not failed:
                write_json(self, {"ok": False, "error": "No failed lines to retry."}, HTTPStatus.BAD_REQUEST)
                return
            thread = threading.Thread(target=line_worker, args=(data, failed[0]), daemon=True)
            thread.start()
            write_json(self, {"ok": True, "line_index": failed[0]})
            return

        if parsed.path == "/api/cancel":
            cancel_event.set()
            push_log("[Cancel] cancellation requested.")
            write_json(self, {"ok": True})
            return

        write_json(self, {"error": "Not found"}, HTTPStatus.NOT_FOUND)


def main() -> None:
    ensure_data_dirs()
    server = ThreadingHTTPServer(("127.0.0.1", 7860), Handler)
    print("MiMo Dialogue Workflow: http://127.0.0.1:7860", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
