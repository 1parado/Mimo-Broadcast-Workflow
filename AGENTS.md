# Repository Guidelines

## Project Structure & Module Organization

This repository is a local MiMo dialogue-to-audio workflow. Core configuration lives in `workflow.json`, which defines dialogue lines, voices, output paths, and merge options. Command-line execution is implemented in `scripts/run_workflow.py`. The local web console is in `web/server.py`, with zero-dependency frontend assets in `web/static/index.html`, `web/static/app.js`, and `web/static/styles.css`.

Runtime-generated files are expected under `outputs/` and `data/` when the workflow or web UI is used. Keep generated audio, project snapshots, and history out of source changes unless they are intentionally part of a fixture or example.

## Build, Test, and Development Commands

- `python web\server.py` starts the local web console at `http://127.0.0.1:7860`.
- `python scripts\run_workflow.py workflow.json` runs the full workflow from the command line.
- `python -m py_compile scripts\run_workflow.py web\server.py` performs a quick Python syntax check.
- `python -m json.tool workflow.json` validates and pretty-prints the workflow configuration.

Before running audio generation, ensure `MIMO_API_KEY` is set, FFmpeg is available on `PATH`, and the MiMo TTS skill exists in one of the default locations or `MIMO_SKILL_DIR`.

## Coding Style & Naming Conventions

Python code uses 4-space indentation, type hints where useful, `pathlib.Path` for filesystem paths, and small helper functions for workflow steps. Prefer explicit errors with `WorkflowError` for user-facing workflow failures.

Frontend code is plain JavaScript, HTML, and CSS with no build step. Use camelCase for JavaScript variables and functions, descriptive DOM IDs, and keep UI text consistent with the existing bilingual workflow interface.

## Testing Guidelines

There is no formal test suite yet. For changes to Python workflow logic, run `py_compile` and validate `workflow.json`. For web/API changes, start `python web\server.py`, open the local UI, and verify `/api/health`, save, preview, and run/cancel paths as applicable. Avoid live TTS calls in routine checks unless credentials and cost are intentional.

## Commit & Pull Request Guidelines

No reliable commit-message convention was available from the local history. Use short imperative commits such as `Add preview mix validation` or `Fix workflow status polling`.

Pull requests should include a concise summary, affected commands or UI flows, manual verification steps, and screenshots for visible web UI changes. Note any required environment variables, FFmpeg assumptions, or MiMo skill path changes.

## Security & Configuration Tips

Do not commit API keys, generated packages, or local absolute paths unless they are documented examples. Prefer environment variables for secrets and keep user-specific paths configurable through `MIMO_SKILL_DIR`.
