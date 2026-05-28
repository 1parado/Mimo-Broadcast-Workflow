const voices = ["冰糖", "茉莉", "苏打", "白桦", "Mia", "Chloe", "Milo", "Dean"];
const engines = [
  ["preset", "Preset"],
  ["voicedesign", "Voice Design"],
  ["voiceclone", "Voice Clone"]
];

let workflow = null;
let polling = null;
let lastStatus = {};

const $ = (id) => document.getElementById(id);

function optionList(select, values) {
  select.innerHTML = "";
  values.forEach((item) => {
    const value = Array.isArray(item) ? item[0] : item;
    const label = Array.isArray(item) ? item[1] : item;
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  });
}

function renderWorkflow() {
  workflow.defaults ||= {};
  workflow.merge ||= { enabled: true };
  workflow.roles ||= [];
  workflow.lines ||= [];

  optionList($("voiceSelect"), voices);
  optionList($("engineSelect"), engines);

  $("projectName").value = workflow.name || "mimo-dialogue-demo";
  $("outputDir").value = workflow.output_dir || "outputs/demo";
  $("mergeFile").value = workflow.merge.output || "dialogue.wav";
  $("contextInput").value = workflow.defaults.context || "";
  $("engineSelect").value = workflow.defaults.engine || "preset";
  $("voiceSelect").value = workflow.defaults.voice || "冰糖";
  $("pauseMs").value = workflow.defaults.pause_ms ?? 350;
  $("sampleRate").value = workflow.merge.sample_rate || 44100;
  $("channels").value = workflow.merge.channels || 2;

  renderRoles();
  renderLines();
  syncWorkflow();
}

function renderRoles() {
  const wrap = $("rolesEditor");
  wrap.innerHTML = "";
  workflow.roles.forEach((role, index) => {
    const item = document.createElement("article");
    item.className = "roleItem";
    item.innerHTML = `
      <div class="roleMeta">
        <label>Name<input data-field="name" value="${escapeAttr(role.name || "")}" autocomplete="off"></label>
        <label>Voice<select data-field="voice">${voiceOptions(role.voice || "")}</select></label>
        <button class="deleteBtn" type="button">Delete</button>
      </div>
      <label>Role Context<textarea data-field="context" spellcheck="false">${escapeHtml(role.context || "")}</textarea></label>
    `;
    bindFields(item, role);
    item.querySelector(".deleteBtn").addEventListener("click", () => {
      workflow.roles.splice(index, 1);
      renderRoles();
      syncWorkflow();
    });
    wrap.appendChild(item);
  });
}

function renderLines() {
  const wrap = $("linesEditor");
  wrap.innerHTML = "";
  workflow.lines.forEach((line, index) => {
    const status = lastStatus[String(index + 1)] || {};
    const item = document.createElement("article");
    item.className = `lineItem ${status.status ? `is-${status.status}` : ""}`;
    item.innerHTML = `
      <div class="lineTop">
        <span class="lineBadge">${escapeHtml(status.status || "draft")}</span>
        <div class="lineActions">
          ${line.segment_path ? `<audio controls preload="none" src="${mediaUrl(line.segment_path)}"></audio>` : ""}
          <button class="lineRunBtn" type="button">${line.segment_path ? "Regenerate" : "Generate"}</button>
        </div>
      </div>
      ${renderCandidates(line, index)}
      <div class="lineMeta">
        <label>ID<input data-field="id" value="${escapeAttr(line.id || String(index + 1).padStart(3, "0"))}" autocomplete="off"></label>
        <label>Speaker<input data-field="speaker" value="${escapeAttr(line.speaker || "")}" autocomplete="off" list="roleNames"></label>
        <label>Voice<select data-field="voice">${voiceOptions(line.voice || "")}</select></label>
        <button class="deleteBtn" type="button">Delete</button>
      </div>
      <div class="lineMeta lineMetaP1">
        <label>Pause ms<input data-field="pause_ms" type="number" min="0" step="50" value="${escapeAttr(line.pause_ms ?? "")}"></label>
        <label>Segment Path<input data-field="segment_path" value="${escapeAttr(line.segment_path || "")}" autocomplete="off"></label>
        <label class="checkLabel"><input data-field="locked" type="checkbox" ${line.locked ? "checked" : ""}> Lock clip</label>
      </div>
      <label>Text<textarea data-field="text" spellcheck="false">${escapeHtml(line.text || "")}</textarea></label>
      <label class="lineContext">Context Override<textarea data-field="context" spellcheck="false">${escapeHtml(line.context || "")}</textarea></label>
      <p class="lineDetail">${escapeHtml(status.detail || "将 voice/context 留空时，会继承同名角色配置。")}</p>
    `;
    bindFields(item, line);
    item.querySelector(".deleteBtn").addEventListener("click", () => {
      workflow.lines.splice(index, 1);
      renderLines();
      syncWorkflow();
    });
    item.querySelector(".lineRunBtn").addEventListener("click", () => runLine(index + 1).catch(showError));
    wrap.appendChild(item);
  });

  let datalist = document.getElementById("roleNames");
  if (!datalist) {
    datalist = document.createElement("datalist");
    datalist.id = "roleNames";
    document.body.appendChild(datalist);
  }
  datalist.innerHTML = workflow.roles.map((role) => `<option value="${escapeAttr(role.name || "")}"></option>`).join("");
}

function bindFields(container, target) {
  container.querySelectorAll("[data-field]").forEach((field) => {
    const update = () => {
      if (field.type === "checkbox") {
        target[field.dataset.field] = field.checked;
      } else if (field.type === "number" && field.value !== "") {
        target[field.dataset.field] = Number(field.value);
      } else {
        target[field.dataset.field] = field.value;
      }
      syncWorkflow();
    };
    field.addEventListener("input", update);
    field.addEventListener("change", update);
  });
}

function syncWorkflow() {
  workflow.name = $("projectName").value || "mimo-dialogue-demo";
  workflow.output_dir = $("outputDir").value || "outputs/demo";
  workflow.defaults.context = $("contextInput").value;
  workflow.defaults.engine = $("engineSelect").value;
  workflow.defaults.voice = $("voiceSelect").value;
  workflow.defaults.pause_ms = Number($("pauseMs").value || 0);
  workflow.merge.output = $("mergeFile").value || "dialogue.wav";
  workflow.merge.sample_rate = Number($("sampleRate").value || 44100);
  workflow.merge.channels = Number($("channels").value || 2);
  workflow.merge.enabled = true;
  workflow.merge.export_mp3 = true;
  workflow.merge.export_subtitles = true;
  $("lineCount").textContent = `${workflow.lines.length} lines`;
  renderEstimate();
}

function collectWorkflow() {
  syncWorkflow();
  workflow.roles = workflow.roles.map((role) => ({
    name: role.name || "",
    engine: role.engine || workflow.defaults.engine || "preset",
    voice: role.voice || "",
    context: role.context || ""
  }));
  workflow.lines = workflow.lines.map((line) => ({
    id: line.id || "",
    speaker: line.speaker || "",
    voice: line.voice || "",
    context: line.context || "",
    text: line.text || "",
    pause_ms: line.pause_ms === "" ? "" : line.pause_ms,
    locked: Boolean(line.locked),
    segment_path: line.segment_path || "",
    candidate_paths: Array.isArray(line.candidate_paths) ? line.candidate_paths : []
  }));
  return workflow;
}

async function loadWorkflow() {
  const res = await fetch("/api/workflow");
  workflow = await res.json();
  renderWorkflow();
}

async function saveWorkflow() {
  const res = await fetch("/api/workflow", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectWorkflow())
  });
  if (!res.ok) throw new Error("Save failed");
  $("statusText").textContent = "saved";
}

async function saveProject() {
  await saveWorkflow();
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectWorkflow())
  });
  if (!res.ok) throw new Error("Project save failed");
  await loadProjects();
  $("statusText").textContent = "project saved";
}

async function runWorkflow() {
  await saveWorkflow();
  const res = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectWorkflow())
  });
  if (!res.ok) throw await apiError(res);
  startPolling();
}

async function runLine(lineIndex) {
  await saveWorkflow();
  const res = await fetch("/api/run-line", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workflow: collectWorkflow(), line_index: lineIndex })
  });
  if (!res.ok) throw await apiError(res);
  startPolling();
}

async function retryFailed() {
  const res = await fetch("/api/retry-failed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workflow: collectWorkflow() })
  });
  if (!res.ok) throw await apiError(res);
  startPolling();
}

async function cancelWorkflow() {
  await fetch("/api/cancel", { method: "POST" });
  await pollStatus();
}

async function loadHealth() {
  const res = await fetch("/api/health");
  const data = await res.json();
  const rows = [
    ["API Key", data.api_key],
    ["FFmpeg", Boolean(data.ffmpeg)],
    ["MiMo Skill", Boolean(data.skill_dir)]
  ];
  $("healthList").innerHTML = rows
    .map(([label, ok]) => `<div class="${ok ? "ok" : "bad"}"><span>${label}</span><b>${ok ? "OK" : "Missing"}</b></div>`)
    .join("");
  if (data.issues?.length) {
    $("healthList").innerHTML += `<p class="healthIssue">${escapeHtml(data.issues[0])}</p>`;
  }
}

async function loadProjects() {
  const res = await fetch("/api/projects");
  await res.json();
}

async function loadHistory() {
  const res = await fetch("/api/history");
  const data = await res.json();
  const history = data.history || [];
  $("historyList").innerHTML =
    history.slice(0, 6).map((item) => `
      <div class="historyItem">
        <span>${escapeHtml(item.type || "run")} · ${escapeHtml(item.status || "")}</span>
        <strong>${escapeHtml(item.project || "project")}</strong>
      </div>
    `).join("") || `<p class="emptyText">No runs yet.</p>`;
}

async function pollStatus() {
  const res = await fetch("/api/status");
  const data = await res.json();
  lastStatus = data.line_status || {};
  $("statusText").textContent = data.status || "idle";
  $("logs").textContent = (data.logs || []).join("\n");
  $("logs").scrollTop = $("logs").scrollHeight;
  if (data.result?.exports) {
    $("resultPath").innerHTML = renderExports(data.result.exports);
  } else if (data.result?.merged) {
    $("resultPath").textContent = data.result.merged;
  } else if (data.result?.segment) {
    $("resultPath").textContent = data.result.segment;
    const idx = Number(data.result.line_index);
    if (idx && workflow.lines[idx - 1]) {
      workflow.lines[idx - 1].candidate_paths ||= [];
      if (!workflow.lines[idx - 1].candidate_paths.includes(data.result.segment)) {
        workflow.lines[idx - 1].candidate_paths.unshift(data.result.segment);
        workflow.lines[idx - 1].candidate_paths = workflow.lines[idx - 1].candidate_paths.slice(0, 5);
      }
      workflow.lines[idx - 1].segment_path = data.result.segment;
      workflow.lines[idx - 1].locked = true;
      await saveWorkflow();
    }
  } else if (data.error) {
    $("resultPath").textContent = data.error;
  }
  renderLines();
  if (data.running) {
    startPolling();
  } else if (polling) {
    clearInterval(polling);
    polling = null;
    await loadHistory();
  }
}

function startPolling() {
  pollStatus();
  if (!polling) polling = setInterval(pollStatus, 1200);
}

function addLine() {
  workflow.lines.push({
    id: String(workflow.lines.length + 1).padStart(3, "0"),
    speaker: workflow.roles[0]?.name || "角色",
    voice: "",
    context: "",
    pause_ms: "",
    locked: false,
    segment_path: "",
    candidate_paths: [],
    text: "新的台词。"
  });
  renderLines();
  syncWorkflow();
}

function renderEstimate() {
  if (!$("estimateList") || !workflow) return;
  const lines = workflow.lines || [];
  const chars = lines.reduce((sum, line) => sum + countChars(line.text || ""), 0);
  const generated = lines.filter((line) => line.segment_path).length;
  const locked = lines.filter((line) => line.locked).length;
  const calls = lines.filter((line) => !(line.locked && line.segment_path)).length;
  $("estimateList").innerHTML = `
    <div><span>Chars</span><b>${chars}</b></div>
    <div><span>Calls</span><b>${calls}</b></div>
    <div><span>Generated</span><b>${generated}/${lines.length}</b></div>
    <div><span>Locked</span><b>${locked}</b></div>
  `;
}

function parseScript(raw) {
  const parsed = [];
  raw.split(/\r?\n/).forEach((row) => {
    const line = row.trim();
    if (!line) return;
    const match = line.match(/^([^:：]{1,24})[:：]\s*(.+)$/);
    if (match) {
      parsed.push({ speaker: match[1].trim(), text: match[2].trim() });
    } else if (parsed.length) {
      parsed[parsed.length - 1].text += `\n${line}`;
    } else {
      parsed.push({ speaker: workflow.roles[0]?.name || "旁白", text: line });
    }
  });
  return parsed.map((line, index) => ({
    id: String(index + 1).padStart(3, "0"),
    speaker: line.speaker,
    voice: "",
    context: "",
    text: line.text,
    pause_ms: "",
    locked: false,
    segment_path: "",
    candidate_paths: []
  }));
}

function importScript() {
  const parsed = parseScript($("scriptPaste").value);
  if (!parsed.length) {
    showError(new Error("没有解析到有效台词。请使用“角色：台词”格式。"));
    return;
  }
  const knownRoles = new Set(workflow.roles.map((role) => role.name));
  parsed.forEach((line) => {
    if (line.speaker && !knownRoles.has(line.speaker)) {
      workflow.roles.push({
        name: line.speaker,
        engine: workflow.defaults.engine || "preset",
        voice: workflow.defaults.voice || "冰糖",
        context: ""
      });
      knownRoles.add(line.speaker);
    }
  });
  workflow.lines = parsed;
  $("importBox").hidden = true;
  renderRoles();
  renderLines();
  syncWorkflow();
}

function countChars(text) {
  return String(text).replace(/\s/g, "").length;
}

function mediaUrl(path) {
  return `/media?path=${encodeURIComponent(path)}`;
}

function renderCandidates(line, index) {
  const candidates = Array.isArray(line.candidate_paths) ? line.candidate_paths : [];
  if (!candidates.length) return "";
  return `
    <div class="candidateStrip">
      ${candidates
        .map(
          (path, candidateIndex) => `
            <div class="candidateItem">
              <audio controls preload="none" src="${mediaUrl(path)}"></audio>
              <button type="button" data-candidate-line="${index}" data-candidate-path="${escapeAttr(path)}">Use ${candidateIndex + 1}</button>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderExports(exports) {
  const links = [];
  if (exports.wav) links.push(`<a href="${mediaUrl(exports.wav)}" target="_blank" rel="noreferrer">WAV</a>`);
  if (exports.mp3) links.push(`<a href="${mediaUrl(exports.mp3)}" target="_blank" rel="noreferrer">MP3</a>`);
  if (exports.subtitles?.srt) links.push(`<a href="${mediaUrl(exports.subtitles.srt)}" target="_blank" rel="noreferrer">SRT</a>`);
  if (exports.subtitles?.vtt) links.push(`<a href="${mediaUrl(exports.subtitles.vtt)}" target="_blank" rel="noreferrer">VTT</a>`);
  return links.length ? links.join(" ") : "等待生成。";
}

function addRole() {
  workflow.roles.push({
    name: `角色${workflow.roles.length + 1}`,
    engine: workflow.defaults.engine || "preset",
    voice: workflow.defaults.voice || "冰糖",
    context: ""
  });
  renderRoles();
  renderLines();
  syncWorkflow();
}

async function apiError(res) {
  const err = await res.json().catch(() => ({}));
  return new Error(err.error || `Request failed: ${res.status}`);
}

function showError(err) {
  $("statusText").textContent = "error";
  $("logs").textContent = err.message;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function voiceOptions(selected) {
  return ["", ...voices]
    .map((voice) => {
      const label = voice || "Default";
      const isSelected = voice === selected ? " selected" : "";
      return `<option value="${escapeAttr(voice)}"${isSelected}>${escapeHtml(label)}</option>`;
    })
    .join("");
}

["projectName", "outputDir", "mergeFile", "contextInput", "engineSelect", "voiceSelect", "pauseMs", "sampleRate", "channels"].forEach((id) => {
  $(id).addEventListener("input", syncWorkflow);
  $(id).addEventListener("change", syncWorkflow);
});

$("saveBtn").addEventListener("click", () => saveWorkflow().catch(showError));
$("saveProjectBtn").addEventListener("click", () => saveProject().catch(showError));
$("runBtn").addEventListener("click", () => runWorkflow().catch(showError));
$("retryFailedBtn").addEventListener("click", () => retryFailed().catch(showError));
$("cancelBtn").addEventListener("click", () => cancelWorkflow().catch(showError));
$("refreshBtn").addEventListener("click", pollStatus);
$("healthBtn").addEventListener("click", () => loadHealth().catch(showError));
$("historyBtn").addEventListener("click", () => loadHistory().catch(showError));
$("addLineBtn").addEventListener("click", addLine);
$("addRoleBtn").addEventListener("click", addRole);
$("importScriptBtn").addEventListener("click", () => {
  $("importBox").hidden = !$("importBox").hidden;
});
$("closeImportBtn").addEventListener("click", () => {
  $("importBox").hidden = true;
});
$("parseScriptBtn").addEventListener("click", importScript);

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const lineIndex = target.dataset.candidateLine;
  const path = target.dataset.candidatePath;
  if (!lineIndex || !path) return;
  const line = workflow.lines[Number(lineIndex)];
  if (!line) return;
  line.segment_path = path;
  line.locked = true;
  renderLines();
  syncWorkflow();
});

Promise.all([loadWorkflow(), loadHealth(), loadProjects(), loadHistory()])
  .then(pollStatus)
  .catch(showError);
