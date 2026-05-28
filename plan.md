# MiMo Broadcast Workflow Plan

## Current Status

The project has completed the local MVP, P0, and P1 phases. The repository has been pushed to:

```text
https://github.com/1parado/Mimo-Broadcast-Workflow.git
```

Current branch:

```text
main
```

Authors:

```text
1parado, Codex
```

## Product Positioning

MiMo Broadcast Workflow is a local dialogue voice generation workbench for short dramas, games, podcasts, fiction narration, and social video production.

The product should prioritize practical dialogue production workflows over becoming a generic n8n-style automation tool too early. The core value is role consistency, fast per-line iteration, audio review, locked clips, merging, subtitles, and export.

## Completed

### P0: Usable Generation Loop

- [x] Light infinite-canvas workbench
- [x] Environment health check for `MIMO_API_KEY`, MiMo skill, FFmpeg, and Python
- [x] Role library with role name, default voice, and default director prompt
- [x] Dialogue lines inherit role configuration by matching `speaker`
- [x] Per-line voice and context override
- [x] Single-line generation and regeneration
- [x] Failed-line retry entry
- [x] Run history API
- [x] Project save entry
- [x] Output path display for merged audio and generated segments

### P1: Creation Efficiency

- [x] Paste script import with `角色：台词` parsing
- [x] Auto-create roles from imported speakers
- [x] Character count estimate
- [x] Estimated generation call count
- [x] Generated and locked clip counters
- [x] Single-line audio preview
- [x] Candidate clip list for comparing regenerated takes
- [x] Choose candidate clip as current segment
- [x] Lock approved clips so full generation skips them
- [x] Per-line pause duration
- [x] WAV merge output
- [x] MP3 export
- [x] SRT subtitle export
- [x] VTT subtitle export
- [x] Local `/media` endpoint for audio/subtitle preview

## Next Execution Plan

## Current Workflow Gaps

The current product is usable for local dialogue generation and first-pass audio arrangement, but the workflow model is still only partially real. The following gaps should guide the next execution phase:

- Canvas nodes now have registry-backed state, parameters, statuses, and validation, but execution still reuses the legacy audio runner for heavyweight work.
- Node connections are typed and validated with cycle detection, but manual port editing and rich connection creation are still future work.
- Added nodes now have a shared parameter inspector, though deep per-instance execution semantics are still limited by the current linear runner.
- Running selected nodes and downstream branches is available from the inspector, but TTS/Merge/Export execution still maps onto existing line, preview, and full-run APIs.
- Added TTS/Merge/Subtitle/Export nodes now instantiate real configurable parameters instead of only descriptive cards.
- Undo/redo exists for canvas and inspector edits, but a fuller edit history UI is still future work.
- BGM supports one track and SFX supports a single UI row; the underlying schema should support multiple assets with start time, volume, fade, pan, and enable/disable state.
- Asset paths are typed manually, with no file picker, validation, missing-file warning, waveform preview, or asset library.
- Preview mix requires generated `segment_path` values and fails as a workflow operation if clips are missing; the UI should surface this precondition before running.
- Loudness normalization is a one-pass FFmpeg filter; there is no target preset, analysis result, or true peak/loudness report shown to the user.
- Export package exists, but there is no package manifest, relative path normalization, or explicit handoff checklist.
- Project JSON has no schema version or migration path, so future workflow changes may break older saved projects.
- Run history exists, but it is not linked to recoverable project snapshots or resumable job state.
- The local server is trusted-local only; it has no concurrency-safe project locking or validation for malformed workflow edits.
- There are no automated regression tests for workflow JSON migration, graph editing, audio arrangement, or server API behavior.

### P2: Audio Arrangement

Goal: make the generated dialogue usable as a production asset without requiring manual audio editing for common cases.

- [x] Timeline view showing generated clips in sequence
- [x] Per-line visual duration based on FFprobe duration
- [x] BGM track
- [x] Sound effect track
- [x] Clip volume control
- [x] BGM volume control
- [x] Fade in / fade out controls
- [x] Left/right pan controls for character dialogue
- [x] Merge preview before final export
- [x] Loudness normalization
- [x] Export package containing WAV, MP3, subtitles, and project JSON

Acceptance criteria:

- A user can add a BGM file, set volume, merge it with dialogue, and export a final MP3.
- A user can adjust pause, volume, and fade settings without editing JSON manually.
- Exported subtitles roughly align with generated clip durations.

### P3: Workflow Engine

Goal: turn the canvas from a visual metaphor into an actual node execution model.

- [x] Basic canvas node persistence in `workflow.nodes`
- [x] Basic connection persistence in `workflow.connections`
- [x] Add/delete nodes from UI
- [x] Move nodes from UI
- [x] Node registry with executable node definitions
- [x] Typed ports and connection rules
- [x] Graph validation: missing inputs, cycles, unreachable nodes, duplicate singleton nodes
- [x] Node parameter inspector for every node type
- [x] Bind added TTS/Merge/Subtitle/Export nodes to real workflow parameters
- [x] Run a single node
- [x] Run downstream from selected node
- [x] Node status model: idle, dirty, running, completed, failed, skipped
- [x] Dependency invalidation when upstream node parameters change
- [x] Undo/redo for canvas operations
- [x] Save graph layout and selected node safely without affecting execution state
- [ ] Branching and conditional nodes
- [ ] Batch processing node
- [ ] Provider abstraction for TTS engines
- [ ] Import/export workflow templates

Acceptance criteria:

- The canvas state is saved as structured workflow JSON and can be reloaded without losing layout or connections.
- At least Script, Role, TTS, Merge, Subtitle, and Export nodes can be individually configured.
- Running one node updates downstream status without running unrelated nodes.
- Invalid graphs are blocked before execution with actionable UI errors.
- Added node instances have real parameters and are not only visual cards.

### P4: Asset and Template Management

Goal: support repeated production work across many projects.

- [ ] File picker for BGM, SFX, generated segments, voice samples, and export directory
- [ ] Missing asset validation before preview/export
- [ ] Multi-row BGM/SFX asset editor
- [ ] Waveform or duration preview for imported audio assets
- [ ] Role template library
- [ ] Voice sample library
- [ ] Project templates
- [ ] Generated asset search
- [ ] Batch import/export
- [ ] Archive old project outputs
- [ ] Copy project as new version
- [ ] Basic metadata fields: genre, client, episode, version
- [ ] Export package manifest with relative paths and asset checksums

Acceptance criteria:

- A user can create a new project from an existing template.
- A user can reuse role and voice settings across projects.
- Generated audio can be searched by project, role, line text, or date.
- A handoff zip can be opened on another machine with clear missing-asset reporting.

### P5: Collaboration and Reliability

Goal: make the tool safer for larger projects and shared workflows.

- [ ] Workflow JSON schema versioning
- [ ] Project migration for older workflow files
- [ ] Draft/review status per line
- [ ] Notes per line
- [ ] Change history for workflow JSON
- [ ] Import validation and conflict handling
- [ ] Better recovery after interrupted generation
- [ ] Resumable job state for full runs and preview/export runs
- [ ] Project snapshot attached to every run history entry
- [ ] Automated regression tests for runner, API, graph editing, and audio arrangement
- [ ] Optional cloud/project sync layer
- [ ] Permissions model if multi-user mode is introduced

Acceptance criteria:

- Interrupted generation can resume without losing completed clips.
- Review state survives restart.
- A project can be handed off with all required assets and configuration.
- A saved project from an older schema version can be opened or migrated with a clear message.

## Technical Priorities

1. Keep the core runner dependency-light and scriptable.
2. Keep generated outputs, local history, and secrets out of git.
3. Prefer structured project JSON over implicit UI state.
4. Keep MiMo-specific logic isolated so other providers can be added later.
5. Add automated tests once the workflow JSON schema stabilizes.

## Known Risks

- MiMo TTS output is stochastic, so candidate comparison and clip locking are essential.
- Subtitle timing is estimated from generated clip duration; it is good enough for line-level subtitles but not word-level alignment.
- The current UI is zero-build static HTML/CSS/JS; that is simple, but larger P3 workflow editing may eventually benefit from a frontend framework.
- The current local HTTP server is designed for trusted local use, not public deployment.
- The canvas can now create arbitrary visual nodes before the execution engine can run them, so user expectations must be managed through validation and node status.
- Manual asset path entry is error-prone and will become a major usability bottleneck as BGM/SFX/template workflows grow.
- Without schema versioning, every new workflow field increases the risk of breaking older project files.

## Immediate Next Step

Start P3 by implementing a real node registry and inspector. The first slice should make Script, Role, TTS, Merge, Subtitle, and Export nodes load from the registry, validate their connections, and expose editable parameters in one shared inspector panel.
