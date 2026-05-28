from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path
from typing import Any, Callable


PROJECT_ROOT = Path(__file__).resolve().parents[1]
LogFn = Callable[[str], None]


class WorkflowError(RuntimeError):
    pass


def log_default(message: str) -> None:
    print(message, flush=True)


def load_config(config_path: Path) -> dict[str, Any]:
    with config_path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        raise WorkflowError("workflow.json must be a JSON object.")
    if not isinstance(data.get("lines"), list) or not data["lines"]:
        raise WorkflowError("workflow.json needs a non-empty lines array.")
    return data


def resolve_from_root(path_value: str | None, fallback: str) -> Path:
    raw = Path(path_value or fallback)
    return raw if raw.is_absolute() else PROJECT_ROOT / raw


def resolve_skill_dir() -> Path:
    candidates: list[Path] = []

    explicit = os.environ.get("MIMO_SKILL_DIR")
    if explicit:
        candidates.append(Path(explicit))

    skills_path = os.environ.get("SKILLS_PATH") or os.environ.get("MIMO_SKILLS_PATH")
    if skills_path:
        candidates.append(Path(skills_path) / "mimo-v2-5-tts")

    home = Path.home()
    candidates.extend(
        [
            home / ".agents" / "skills" / "mimo-v2-5-tts",
            home / ".codex" / "skills" / "mimo-v2-5-tts",
        ]
    )

    for candidate in candidates:
        if (candidate / "scripts" / "mimo_tts.py").exists():
            return candidate

    checked = "\n".join(f"- {path}" for path in candidates)
    raise WorkflowError(
        "Cannot find MiMo TTS skill. Set MIMO_SKILL_DIR to the skill folder.\n"
        f"Checked:\n{checked}"
    )


def sanitize_filename(value: str) -> str:
    value = re.sub(r"[^\w\-.()\u4e00-\u9fff]+", "_", value.strip(), flags=re.UNICODE)
    return value.strip("_") or "line"


def merged(defaults: dict[str, Any], line: dict[str, Any]) -> dict[str, Any]:
    result = dict(defaults)
    result.update({k: v for k, v in line.items() if v not in (None, "")})
    return result


def role_defaults_for_line(config: dict[str, Any], defaults: dict[str, Any], line: dict[str, Any]) -> dict[str, Any]:
    result = dict(defaults)
    speaker = str(line.get("speaker", "")).strip()
    roles = config.get("roles") or []
    if speaker and isinstance(roles, list):
        for role in roles:
            if isinstance(role, dict) and str(role.get("name", "")).strip() == speaker:
                result.update({k: v for k, v in role.items() if v not in (None, "") and k != "name"})
                break
    return result


def script_for_engine(skill_dir: Path, engine: str) -> Path:
    scripts = {
        "preset": "mimo_tts.py",
        "voicedesign": "mimo_tts_voicedesign.py",
        "voiceclone": "mimo_tts_voiceclone.py",
    }
    try:
        return skill_dir / "scripts" / scripts[engine]
    except KeyError as exc:
        raise WorkflowError(f"Unsupported engine: {engine}") from exc


def run_process(
    cmd: list[str],
    log: LogFn,
    cancel_event: threading.Event | None = None,
    cwd: Path | None = None,
) -> None:
    log("> " + " ".join(f'"{part}"' if " " in part else part for part in cmd))
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd or PROJECT_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )

    assert proc.stdout is not None
    for line in proc.stdout:
        if cancel_event and cancel_event.is_set():
            proc.terminate()
            raise WorkflowError("Workflow cancelled.")
        log(line.rstrip())

    code = proc.wait()
    if code != 0:
        raise WorkflowError(f"Command failed with exit code {code}.")


def generate_line_audio(
    skill_dir: Path,
    output_dir: Path,
    index: int,
    line: dict[str, Any],
    defaults: dict[str, Any],
    log: LogFn,
    cancel_event: threading.Event | None,
    versioned: bool = False,
) -> Path:
    item = merged(defaults, line)
    text = str(item.get("text", "")).strip()
    if not text:
        raise WorkflowError(f"Line {index} has empty text.")

    engine = str(item.get("engine", "preset")).strip()
    script = script_for_engine(skill_dir, engine)
    line_id = sanitize_filename(str(item.get("id") or f"{index:03d}"))
    speaker = sanitize_filename(str(item.get("speaker") or "voice"))
    if versioned:
        stamp = time.strftime("%Y%m%d_%H%M%S")
        out_path = output_dir / "segments" / "candidates" / f"{index:03d}_{line_id}_{speaker}_{stamp}.wav"
    else:
        out_path = output_dir / "segments" / f"{index:03d}_{line_id}_{speaker}.wav"
    out_path.parent.mkdir(parents=True, exist_ok=True)

    cmd = [sys.executable, str(script), "--text", text, "--output", str(out_path)]

    context = str(item.get("context", "")).strip()
    if context:
        cmd.extend(["--context", context])

    if engine == "preset":
        voice = str(item.get("voice", "")).strip()
        if not voice:
            raise WorkflowError(f"Line {index} uses preset engine but has no voice.")
        cmd.extend(["--voice", voice])
    elif engine == "voiceclone":
        voice_file = str(item.get("voice_file", "")).strip()
        if not voice_file:
            raise WorkflowError(f"Line {index} uses voiceclone but has no voice_file.")
        cmd.extend(["--voice-file", str(resolve_from_root(voice_file, voice_file))])
    elif engine != "voicedesign":
        raise WorkflowError(f"Unsupported engine: {engine}")

    log(f"[TTS] line {index}: {line.get('speaker', 'voice')} -> {out_path}")
    run_process(cmd, log, cancel_event)
    return out_path


def audio_duration(path: Path) -> float:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if result.returncode != 0:
        return 0.0
    try:
        return max(float(result.stdout.strip()), 0.0)
    except ValueError:
        return 0.0


def format_srt_time(seconds: float) -> str:
    millis = int(round(seconds * 1000))
    hours, rem = divmod(millis, 3600000)
    minutes, rem = divmod(rem, 60000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def format_vtt_time(seconds: float) -> str:
    return format_srt_time(seconds).replace(",", ".")


def write_subtitles(output_dir: Path, entries: list[dict[str, Any]], base_name: str, log: LogFn) -> dict[str, str]:
    srt_path = output_dir / f"{base_name}.srt"
    vtt_path = output_dir / f"{base_name}.vtt"
    srt_blocks: list[str] = []
    vtt_blocks = ["WEBVTT", ""]

    for idx, entry in enumerate(entries, start=1):
        speaker = str(entry.get("speaker") or "").strip()
        text = str(entry.get("text") or "").strip()
        caption = f"{speaker}: {text}" if speaker else text
        srt_start = format_srt_time(float(entry["start"]))
        srt_end = format_srt_time(float(entry["end"]))
        vtt_start = format_vtt_time(float(entry["start"]))
        vtt_end = format_vtt_time(float(entry["end"]))
        srt_blocks.append(f"{idx}\n{srt_start} --> {srt_end}\n{caption}\n")
        vtt_blocks.append(f"{vtt_start} --> {vtt_end}\n{caption}\n")

    srt_path.write_text("\n".join(srt_blocks), encoding="utf-8")
    vtt_path.write_text("\n".join(vtt_blocks), encoding="utf-8")
    log(f"[Subtitle] {srt_path}")
    log(f"[Subtitle] {vtt_path}")
    return {"srt": str(srt_path), "vtt": str(vtt_path)}


def clamp(value: float, low: float, high: float) -> float:
    return min(max(value, low), high)


def float_value(value: Any, fallback: float) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return fallback


def line_pause_ms(line: dict[str, Any], defaults: dict[str, Any]) -> int:
    return max(int(float_value(line.get("pause_ms"), float_value(defaults.get("pause_ms"), 0))), 0)


def pan_gains(pan: float) -> tuple[float, float]:
    normalized = clamp(pan, -100, 100) / 100
    if normalized < 0:
        return 1.0, 1.0 + normalized
    if normalized > 0:
        return 1.0 - normalized, 1.0
    return 1.0, 1.0


def audio_filter_for_clip(settings: dict[str, Any], duration: float, sample_rate: int, channels: int) -> str:
    volume = clamp(float_value(settings.get("volume"), 1.0), 0.0, 4.0)
    fade_in = max(float_value(settings.get("fade_in_ms"), 0), 0) / 1000
    fade_out = max(float_value(settings.get("fade_out_ms"), 0), 0) / 1000
    parts = [f"aformat=sample_rates={sample_rate}:channel_layouts={'mono' if channels == 1 else 'stereo'}"]
    parts.append(f"volume={volume:.4f}")
    if fade_in > 0:
        parts.append(f"afade=t=in:st=0:d={fade_in:.3f}")
    if fade_out > 0 and duration > 0:
        parts.append(f"afade=t=out:st={max(duration - fade_out, 0):.3f}:d={min(fade_out, duration):.3f}")
    if channels == 2:
        left, right = pan_gains(float_value(settings.get("pan"), 0))
        parts.append(f"pan=stereo|c0={left:.4f}*c0|c1={right:.4f}*c1")
    return ",".join(parts)


def prepare_dialogue_clip(
    source: Path,
    output_dir: Path,
    index: int,
    line: dict[str, Any],
    sample_rate: int,
    channels: int,
    log: LogFn,
) -> tuple[Path, float]:
    duration = audio_duration(source)
    arranged_dir = output_dir / "arranged"
    arranged_dir.mkdir(parents=True, exist_ok=True)
    target = arranged_dir / f"dialogue_{index:03d}.wav"
    audio_filter = audio_filter_for_clip(line, duration, sample_rate, channels)
    run_process(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source),
            "-af",
            audio_filter,
            "-ar",
            str(sample_rate),
            "-ac",
            str(channels),
            "-c:a",
            "pcm_s16le",
            str(target),
        ],
        log,
    )
    return target, audio_duration(target) or duration


def mix_with_beds(
    dialogue_path: Path,
    output_path: Path,
    config: dict[str, Any],
    sample_rate: int,
    channels: int,
    total_duration: float,
    log: LogFn,
) -> Path:
    merge_cfg = config.get("merge") or {}
    inputs = [str(dialogue_path)]
    filter_steps = ["[0:a]volume=1.0[d0]"]
    mix_labels = ["[d0]"]

    bgm = merge_cfg.get("bgm") or {}
    if isinstance(bgm, dict) and str(bgm.get("path") or "").strip():
        bgm_path = resolve_from_root(str(bgm.get("path")), str(bgm.get("path")))
        if bgm_path.exists():
            input_index = len(inputs)
            inputs.append(str(bgm_path))
            fade_filter = audio_filter_for_clip(bgm, total_duration, sample_rate, channels)
            loop_args = "aloop=loop=-1:size=2147483647," if bgm.get("loop", True) else ""
            filter_steps.append(f"[{input_index}:a]{loop_args}{fade_filter},atrim=0:{total_duration:.3f},asetpts=PTS-STARTPTS[bgm]")
            mix_labels.append("[bgm]")
        else:
            log(f"[BGM] skipped missing file: {bgm_path}")

    for sfx_index, sfx in enumerate(merge_cfg.get("sfx") or [], start=1):
        if not isinstance(sfx, dict) or not str(sfx.get("path") or "").strip():
            continue
        sfx_path = resolve_from_root(str(sfx.get("path")), str(sfx.get("path")))
        if not sfx_path.exists():
            log(f"[SFX] skipped missing file: {sfx_path}")
            continue
        input_index = len(inputs)
        inputs.append(str(sfx_path))
        start_ms = max(int(float_value(sfx.get("start_s"), 0) * 1000), 0)
        duration = audio_duration(sfx_path)
        sfx_filter = audio_filter_for_clip(sfx, duration, sample_rate, channels)
        label = f"sfx{sfx_index}"
        filter_steps.append(f"[{input_index}:a]{sfx_filter},adelay={start_ms}:all=1[{label}]")
        mix_labels.append(f"[{label}]")

    if len(inputs) == 1:
        shutil.copyfile(dialogue_path, output_path)
        return output_path

    filter_steps.append(f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=first:dropout_transition=0[mix]")
    cmd = ["ffmpeg", "-y"]
    for path in inputs:
        cmd.extend(["-i", path])
    cmd.extend(
        [
            "-filter_complex",
            ";".join(filter_steps),
            "-map",
            "[mix]",
            "-ar",
            str(sample_rate),
            "-ac",
            str(channels),
            "-c:a",
            "pcm_s16le",
            str(output_path),
        ]
    )
    log(f"[Mix] dialogue + {len(inputs) - 1} bed tracks -> {output_path}")
    run_process(cmd, log)
    return output_path


def normalize_loudness(source: Path, target: Path, sample_rate: int, channels: int, log: LogFn) -> Path:
    temp_target = target.with_name(f"{target.stem}.loudnorm{target.suffix}")
    run_process(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source),
            "-af",
            "loudnorm=I=-16:TP=-1.5:LRA=11",
            "-ar",
            str(sample_rate),
            "-ac",
            str(channels),
            "-c:a",
            "pcm_s16le",
            str(temp_target),
        ],
        log,
    )
    if target.exists():
        target.unlink()
    temp_target.replace(target)
    return target


def write_export_package(output_dir: Path, exports: dict[str, Any], config: dict[str, Any], base_name: str, log: LogFn) -> str:
    project_json = output_dir / f"{base_name}.project.json"
    project_json.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    package_path = output_dir / f"{base_name}.package.zip"
    with zipfile.ZipFile(package_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for key in ("wav", "mp3"):
            path = exports.get(key)
            if path and Path(path).exists():
                archive.write(path, Path(path).name)
        subtitles = exports.get("subtitles") or {}
        for key in ("srt", "vtt"):
            path = subtitles.get(key)
            if path and Path(path).exists():
                archive.write(path, Path(path).name)
        archive.write(project_json, project_json.name)
    log(f"[Package] {package_path}")
    return str(package_path)


def check_environment() -> dict[str, Any]:
    health: dict[str, Any] = {
        "api_key": bool(os.environ.get("MIMO_API_KEY")),
        "python": sys.executable,
        "ffmpeg": shutil.which("ffmpeg"),
        "skill_dir": None,
        "ok": False,
        "issues": [],
    }
    try:
        health["skill_dir"] = str(resolve_skill_dir())
    except Exception as exc:
        health["issues"].append(str(exc))
    if not health["api_key"]:
        health["issues"].append("MIMO_API_KEY is not set.")
    if not health["ffmpeg"]:
        health["issues"].append("ffmpeg was not found in PATH.")
    health["ok"] = not health["issues"]
    return health


def make_silence(path: Path, milliseconds: int, sample_rate: int, channels: int, log: LogFn) -> None:
    if milliseconds <= 0:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    channel_layout = "mono" if channels == 1 else "stereo"
    duration = max(milliseconds, 1) / 1000
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"anullsrc=r={sample_rate}:cl={channel_layout}",
        "-t",
        f"{duration:.3f}",
        "-c:a",
        "pcm_s16le",
        str(path),
    ]
    run_process(cmd, log)


def merge_audio(
    output_dir: Path,
    segments: list[dict[str, Any]],
    config: dict[str, Any],
    defaults: dict[str, Any],
    log: LogFn,
) -> dict[str, Any]:
    merge_cfg = config.get("merge") or {}
    sample_rate = int(merge_cfg.get("sample_rate", 44100))
    channels = int(merge_cfg.get("channels", 2))
    output_name = str(merge_cfg.get("output") or "dialogue.wav")
    merged_path = output_dir / output_name
    base_name = merged_path.stem
    list_path = output_dir / "concat.txt"

    concat_items: list[Path] = []
    subtitle_entries: list[dict[str, Any]] = []
    timeline_entries: list[dict[str, Any]] = []
    cursor = 0.0
    for idx, segment_info in enumerate(segments):
        segment = Path(segment_info["path"])
        line = segment_info.get("line") or {}
        arranged_segment, duration = prepare_dialogue_clip(segment, output_dir, idx + 1, line, sample_rate, channels, log)
        concat_items.append(arranged_segment)
        line["duration_s"] = round(duration, 3)
        line["timeline_start_s"] = round(cursor, 3)
        line["timeline_end_s"] = round(cursor + duration, 3)
        subtitle_entries.append(
            {
                "start": cursor,
                "end": cursor + duration,
                "speaker": line.get("speaker", ""),
                "text": line.get("text", ""),
            }
        )
        timeline_entries.append(
            {
                "index": idx + 1,
                "id": line.get("id", ""),
                "speaker": line.get("speaker", ""),
                "text": line.get("text", ""),
                "path": str(segment),
                "duration_s": round(duration, 3),
                "start_s": round(cursor, 3),
                "end_s": round(cursor + duration, 3),
                "pause_ms": line_pause_ms(line, defaults),
                "locked": bool(line.get("locked")),
            }
        )
        cursor += duration
        pause_ms = line_pause_ms(line, defaults)
        if idx < len(segments) - 1 and pause_ms > 0:
            silence = output_dir / "segments" / f"silence_{idx + 1:03d}.wav"
            make_silence(silence, pause_ms, sample_rate, channels, log)
            concat_items.append(silence)
            cursor += pause_ms / 1000

    with list_path.open("w", encoding="utf-8") as f:
        for item in concat_items:
            escaped = item.resolve().as_posix().replace("'", "'\\''")
            f.write(f"file '{escaped}'\n")

    dialogue_path = output_dir / f"{base_name}.dialogue.wav"
    mix_source_path = output_dir / f"{base_name}.mix_source.wav"
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(list_path),
        "-ar",
        str(sample_rate),
        "-ac",
        str(channels),
        "-c:a",
        "pcm_s16le",
        str(dialogue_path),
    ]
    log(f"[Merge] {len(segments)} clips -> {dialogue_path}")
    run_process(cmd, log)
    mix_with_beds(dialogue_path, mix_source_path, config, sample_rate, channels, cursor, log)
    if merge_cfg.get("loudness_normalize", False):
        normalize_loudness(mix_source_path, merged_path, sample_rate, channels, log)
    elif mix_source_path != merged_path:
        if merged_path.exists():
            merged_path.unlink()
        mix_source_path.replace(merged_path)
    exports: dict[str, Any] = {"wav": str(merged_path)}

    if merge_cfg.get("export_mp3", True):
        mp3_path = merged_path.with_suffix(".mp3")
        run_process(["ffmpeg", "-y", "-i", str(merged_path), "-codec:a", "libmp3lame", "-q:a", "2", str(mp3_path)], log)
        exports["mp3"] = str(mp3_path)

    if merge_cfg.get("export_subtitles", True):
        exports["subtitles"] = write_subtitles(output_dir, subtitle_entries, base_name, log)

    exports["timeline"] = timeline_entries
    if merge_cfg.get("export_package", True):
        exports["package"] = write_export_package(output_dir, exports, config, base_name, log)

    return exports


def collect_existing_segments(config: dict[str, Any], defaults: dict[str, Any]) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    for index, line in enumerate(config.get("lines") or [], start=1):
        if not isinstance(line, dict):
            continue
        raw_path = str(line.get("segment_path") or "").strip()
        if not raw_path:
            raise WorkflowError(f"Line {index} has no generated segment_path for preview.")
        segment_path = resolve_from_root(raw_path, raw_path)
        if not segment_path.exists():
            raise WorkflowError(f"Line {index} segment does not exist: {segment_path}")
        line_defaults = role_defaults_for_line(config, defaults, line)
        arranged_line = merged(line_defaults, line)
        segments.append({"path": str(segment_path), "line": arranged_line, "locked": bool(line.get("locked"))})
    if not segments:
        raise WorkflowError("No generated clips available for preview.")
    return segments


def preview_arrangement(config: dict[str, Any], log: LogFn = log_default) -> dict[str, Any]:
    defaults = config.get("defaults") or {}
    output_dir = resolve_from_root(str(config.get("output_dir", "")), "outputs/demo")
    output_dir.mkdir(parents=True, exist_ok=True)
    preview_config = json.loads(json.dumps(config, ensure_ascii=False))
    merge_cfg = preview_config.setdefault("merge", {})
    output_name = str(merge_cfg.get("output") or "dialogue.wav")
    preview_name = f"{Path(output_name).stem}.preview.wav"
    merge_cfg["output"] = preview_name
    segments = collect_existing_segments(preview_config, defaults)
    exports = merge_audio(output_dir, segments, preview_config, defaults, log)
    return {
        "output_dir": str(output_dir),
        "segments": [str(item["path"]) for item in segments],
        "merged": exports.get("wav"),
        "exports": exports,
        "preview": True,
    }


def run_workflow(
    config_path: Path,
    log: LogFn = log_default,
    cancel_event: threading.Event | None = None,
    config_override: dict[str, Any] | None = None,
    on_line_status: Callable[[int, str, str | None], None] | None = None,
) -> dict[str, Any]:
    config = config_override or load_config(config_path)
    defaults = config.get("defaults") or {}
    if not isinstance(defaults, dict):
        raise WorkflowError("defaults must be an object.")

    if "MIMO_API_KEY" not in os.environ:
        raise WorkflowError("MIMO_API_KEY is not set.")

    skill_dir = resolve_skill_dir()
    output_dir = resolve_from_root(str(config.get("output_dir", "")), "outputs/demo")
    output_dir.mkdir(parents=True, exist_ok=True)

    log(f"[Start] {config.get('name', 'mimo-dialogue-workflow')}")
    log(f"[Skill] {skill_dir}")
    log(f"[Output] {output_dir}")

    segments: list[dict[str, Any]] = []
    for index, line in enumerate(config["lines"], start=1):
        if cancel_event and cancel_event.is_set():
            raise WorkflowError("Workflow cancelled.")
        if not isinstance(line, dict):
            raise WorkflowError(f"Line {index} must be an object.")
        line_defaults = role_defaults_for_line(config, defaults, line)
        locked_path = resolve_from_root(str(line.get("segment_path", "")), "") if line.get("segment_path") else None
        if line.get("locked") and locked_path and locked_path.exists():
            segments.append({"path": str(locked_path), "line": line, "locked": True})
            if on_line_status:
                on_line_status(index, "locked", str(locked_path))
            log(f"[Locked] line {index}: using {locked_path}")
            continue
        if on_line_status:
            on_line_status(index, "running", None)
        try:
            segment = generate_line_audio(skill_dir, output_dir, index, line, line_defaults, log, cancel_event)
            line["segment_path"] = str(segment)
            segments.append({"path": str(segment), "line": line, "locked": False})
            if on_line_status:
                on_line_status(index, "completed", str(segment))
        except Exception as exc:
            if on_line_status:
                on_line_status(index, "failed", str(exc))
            raise

    exports: dict[str, Any] | None = None
    merge_cfg = config.get("merge") or {}
    if merge_cfg.get("enabled", True):
        exports = merge_audio(output_dir, segments, config, defaults, log)

    result = {
        "output_dir": str(output_dir),
        "segments": [str(item["path"]) for item in segments],
        "merged": exports.get("wav") if exports else None,
        "exports": exports or {},
    }
    log("[Done] workflow completed.")
    return result


def run_single_line(
    config: dict[str, Any],
    line_index: int,
    log: LogFn = log_default,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    defaults = config.get("defaults") or {}
    if "MIMO_API_KEY" not in os.environ:
        raise WorkflowError("MIMO_API_KEY is not set.")

    lines = config.get("lines") or []
    if line_index < 1 or line_index > len(lines):
        raise WorkflowError(f"Line index out of range: {line_index}")

    skill_dir = resolve_skill_dir()
    output_dir = resolve_from_root(str(config.get("output_dir", "")), "outputs/demo")
    output_dir.mkdir(parents=True, exist_ok=True)

    line = lines[line_index - 1]
    if not isinstance(line, dict):
        raise WorkflowError(f"Line {line_index} must be an object.")

    line_defaults = role_defaults_for_line(config, defaults, line)
    segment = generate_line_audio(skill_dir, output_dir, line_index, line, line_defaults, log, cancel_event, versioned=True)
    return {"segment": str(segment), "line_index": line_index, "output_dir": str(output_dir)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Run a MiMo TTS dialogue workflow.")
    parser.add_argument("config", nargs="?", default="workflow.json")
    args = parser.parse_args()

    try:
        run_workflow(resolve_from_root(args.config, args.config))
        return 0
    except Exception as exc:
        print(f"[Error] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
