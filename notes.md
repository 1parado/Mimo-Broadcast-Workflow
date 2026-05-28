# Notes: MiMo Workflow Product/UI

## Sources

### Web Interface Guidelines
- Source: https://raw.githubusercontent.com/vercel-labs/web-interface-guidelines/main/command.md
- Key points used:
  - Interactive elements need semantic buttons and visible focus states.
  - Form controls need labels, names, correct types, and actionable errors.
  - Async updates need clear status and should be announced where useful.
  - Long user-generated text needs wrapping/truncation.
  - Destructive actions need confirmation or undo affordance.

## Synthesized Findings

### Product
- The current MVP proves the pipeline, but needs project/task persistence before it can handle real dialogue work.
- Role consistency is central to dialogue generation; role-level voice/context should drive per-line defaults.
- Single-line generation and retry are required to reduce API waste and iteration time.

### UI
- Light infinite-canvas styling should keep the node metaphor, but expose practical controls close to the canvas.
- Dense panels are appropriate because the app is an operational creator tool rather than a marketing page.
- Status should be visible at app, task, and line levels.

