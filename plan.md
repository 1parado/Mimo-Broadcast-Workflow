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

- [ ] Node registry
- [ ] Add/delete nodes from UI
- [ ] Node parameter inspector
- [ ] Node connection data model
- [ ] Run a single node
- [ ] Run downstream from selected node
- [ ] Branching and conditional nodes
- [ ] Batch processing node
- [ ] Provider abstraction for TTS engines
- [ ] Import/export workflow templates

Acceptance criteria:

- The canvas state is saved as structured workflow JSON.
- At least Script, Role, TTS, Merge, Subtitle, and Export nodes can be individually configured.
- Running one node updates downstream status without running unrelated nodes.

### P4: Asset and Template Management

Goal: support repeated production work across many projects.

- [ ] Role template library
- [ ] Voice sample library
- [ ] Project templates
- [ ] Generated asset search
- [ ] Batch import/export
- [ ] Archive old project outputs
- [ ] Copy project as new version
- [ ] Basic metadata fields: genre, client, episode, version

Acceptance criteria:

- A user can create a new project from an existing template.
- A user can reuse role and voice settings across projects.
- Generated audio can be searched by project, role, line text, or date.

### P5: Collaboration and Reliability

Goal: make the tool safer for larger projects and shared workflows.

- [ ] Draft/review status per line
- [ ] Notes per line
- [ ] Change history for workflow JSON
- [ ] Import validation and conflict handling
- [ ] Better recovery after interrupted generation
- [ ] Optional cloud/project sync layer
- [ ] Permissions model if multi-user mode is introduced

Acceptance criteria:

- Interrupted generation can resume without losing completed clips.
- Review state survives restart.
- A project can be handed off with all required assets and configuration.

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

## Immediate Next Step

Start P2 by adding timeline metadata to workflow lines and creating a timeline panel that renders each generated segment with duration, pause, and lock status.
