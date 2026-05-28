const voices = ["冰糖", "茉莉", "苏打", "白桦", "Mia", "Chloe", "Milo", "Dean"];
const engines = [
  ["preset", "Preset"],
  ["voicedesign", "Voice Design"],
  ["voiceclone", "Voice Clone"]
];

let workflow = null;
let polling = null;
let lastStatus = {};
let selectedNodeId = null;
let dragState = null;
let suppressNextNodeClick = false;

const $ = (id) => document.getElementById(id);

function setFieldValue(id, value) {
  const field = $(id);
  if (field) field.value = value;
}

function setFieldChecked(id, value) {
  const field = $(id);
  if (field) field.checked = Boolean(value);
}

function fieldValue(id, fallback = "") {
  const field = $(id);
  return field ? field.value : fallback;
}

function fieldNumber(id, fallback = 0) {
  const field = $(id);
  return field ? Number(field.value || 0) : Number(fallback || 0);
}

function fieldChecked(id, fallback = false) {
  const field = $(id);
  return field ? field.checked : Boolean(fallback);
}

const nodeTypes = {
  script: { tag: "Script", sub: "lines", tone: "amber", title: "台词输入", body: "按角色拆分对白，支持单句覆盖音色和导演提示。", width: 280 },
  roles: { tag: "Roles", sub: "library", tone: "green", title: "角色库", body: "角色配置会自动继承到同名 speaker 的台词。", width: 280 },
  tts: { tag: "MiMo V2.5", sub: "TTS", tone: "blue", title: "语音生成", body: "调用 MiMo 生成对白片段。", width: 340 },
  merge: { tag: "FFmpeg", sub: "merge", tone: "violet", title: "音频合并", body: "合并对白、停顿、BGM 与音效。", width: 330 },
  result: { tag: "Result", sub: "assets", tone: "rose", title: "输出结果", body: "等待生成。", width: 180 },
  custom: { tag: "Node", sub: "draft", tone: "cyan", title: "新节点", body: "待配置的工作流节点。", width: 260 }
};

const addableNodeTypes = ["script", "roles", "tts", "merge", "result", "custom"];

function defaultWorkflowNodes() {
  return [
    { id: "script", type: "script", x: 58, y: 116 },
    { id: "roles", type: "roles", x: 372, y: 220 },
    { id: "tts", type: "tts", x: 780, y: 76 },
    { id: "merge", type: "merge", x: 790, y: 378 },
    { id: "result", type: "result", x: 1086, y: 220 }
  ];
}

function defaultWorkflowConnections() {
  return [
    { from: "script", to: "roles" },
    { from: "roles", to: "tts" },
    { from: "roles", to: "merge" },
    { from: "merge", to: "result" }
  ];
}

function optionList(select, values) {
  if (!select) return;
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

function normalizeNodes(nodes) {
  if (!Array.isArray(nodes) || !nodes.length) return defaultWorkflowNodes();
  return nodes.map((node, index) => ({
    id: String(node.id || `node-${index + 1}`),
    type: nodeTypes[node.type] ? node.type : "custom",
    x: Number(node.x ?? 80 + index * 300),
    y: Number(node.y ?? 120),
    title: node.title || "",
    body: node.body || ""
  }));
}

function normalizeConnections(connections) {
  if (!Array.isArray(connections) || !connections.length) return defaultWorkflowConnections();
  return connections
    .filter((connection) => connection && connection.from && connection.to)
    .map((connection) => ({ from: String(connection.from), to: String(connection.to) }));
}

function renderCanvas() {
  const wrap = $("canvasNodes");
  const wires = $("canvasWires");
  if (!wrap || !wires || !workflow) return;
  const nodes = normalizeNodes(workflow.nodes);
  workflow.nodes = nodes;
  workflow.connections = normalizeConnections(workflow.connections);
  if (selectedNodeId && !nodes.some((node) => node.id === selectedNodeId)) selectedNodeId = null;
  wrap.innerHTML = nodes.map(renderNode).join("");
  wires.innerHTML = workflow.connections.map((connection) => renderWire(connection, nodes)).join("");
  bindGlobalFields();
}

function hydrateCanvasControls() {
  optionList($("voiceSelect"), voices);
  optionList($("engineSelect"), engines);
  setFieldValue("contextInput", workflow.defaults?.context || "");
  setFieldValue("engineSelect", workflow.defaults?.engine || "preset");
  setFieldValue("voiceSelect", workflow.defaults?.voice || "冰糖");
  setFieldValue("pauseMs", workflow.defaults?.pause_ms ?? 350);
  setFieldValue("sampleRate", workflow.merge?.sample_rate || 44100);
  setFieldValue("channels", workflow.merge?.channels || 2);
}

function renderNode(node) {
  const meta = nodeTypes[node.type] || nodeTypes.custom;
  const title = node.title || meta.title;
  const body = node.body || meta.body || "";
  const width = meta.width || 260;
  return `
    <article class="node workflowNode ${selectedNodeId === node.id ? "isSelected" : ""}" data-node-id="${escapeAttr(node.id)}" data-node-type="${escapeAttr(node.type)}" style="left:${node.x}px;top:${node.y}px;width:${width}px">
      <div class="nodeHead ${escapeAttr(meta.tone)}"><span>${escapeHtml(meta.tag)}</span><small>${escapeHtml(meta.sub)}</small></div>
      ${renderNodeBody(node, title, body)}
      ${selectedNodeId === node.id ? renderNodeActions(node) : ""}
      <i class="port in"></i>
      <i class="port out"></i>
    </article>
  `;
}

function renderNodeBody(node, title, body) {
  if (node.type === "tts" && node.id === "tts") {
    return `
      <div class="grid2">
        <label>Engine<select id="engineSelect" name="engineSelect"></select></label>
        <label>Voice<select id="voiceSelect" name="voiceSelect"></select></label>
      </div>
      <label>Director Prompt<textarea id="contextInput" name="contextInput" spellcheck="false"></textarea></label>
    `;
  }
  if (node.type === "merge" && node.id === "merge") {
    return `
      <div class="grid3">
        <label>Pause<input id="pauseMs" name="pauseMs" type="number" min="0" step="50" /></label>
        <label>Rate<input id="sampleRate" name="sampleRate" type="number" min="8000" step="1000" /></label>
        <label>Ch<select id="channels" name="channels"><option value="1">1</option><option value="2">2</option></select></label>
      </div>
    `;
  }
  if (node.type === "result" && node.id === "result") {
    return `<strong>${escapeHtml(title)}</strong><p id="resultPath">${escapeHtml(body || "等待生成。")}</p>`;
  }
  return `<strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p>`;
}

function renderNodeActions(node) {
  return `
    <div class="nodeActions" data-node-actions="${escapeAttr(node.id)}">
      <div class="nodeActionGrid">
        ${addableNodeTypes
          .map((type) => {
            const meta = nodeTypes[type] || nodeTypes.custom;
            return `<button type="button" data-node-add="${escapeAttr(type)}">${escapeHtml(meta.title)}</button>`;
          })
          .join("")}
      </div>
      <button class="nodeDeleteBtn" type="button" data-node-delete="${escapeAttr(node.id)}">删除节点</button>
    </div>
  `;
}

function renderWire(connection, nodes) {
  const from = nodes.find((node) => node.id === connection.from);
  const to = nodes.find((node) => node.id === connection.to);
  if (!from || !to) return "";
  const fromMeta = nodeTypes[from.type] || nodeTypes.custom;
  const toMeta = nodeTypes[to.type] || nodeTypes.custom;
  const x1 = from.x + (fromMeta.width || 260);
  const y1 = from.y + 82;
  const x2 = to.x;
  const y2 = to.y + 82;
  const mid = Math.max(80, Math.abs(x2 - x1) * 0.5);
  return `<path d="M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}" />`;
}

function addNodeFrom(sourceId, type = "custom") {
  const source = workflow.nodes.find((node) => node.id === sourceId);
  if (!source) return;
  const siblings = workflow.connections.filter((connection) => connection.from === sourceId).length;
  const nodeType = nodeTypes[type] ? type : "custom";
  const meta = nodeTypes[nodeType] || nodeTypes.custom;
  const id = `node-${Date.now().toString(36)}`;
  const newNode = {
    id,
    type: nodeType,
    x: source.x + (nodeTypes[source.type]?.width || 260) + 120,
    y: source.y + siblings * 118,
    title: meta.title,
    body: meta.body || "待配置的工作流节点。"
  };
  workflow.nodes.push(newNode);
  workflow.connections.push({ from: sourceId, to: id });
  selectedNodeId = id;
  renderCanvas();
  hydrateCanvasControls();
  syncWorkflow();
}

function deleteNode(nodeId) {
  const node = workflow.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  workflow.nodes = workflow.nodes.filter((item) => item.id !== nodeId);
  workflow.connections = workflow.connections.filter((connection) => connection.from !== nodeId && connection.to !== nodeId);
  selectedNodeId = null;
  renderCanvas();
  hydrateCanvasControls();
  syncWorkflow();
}

function selectNode(nodeId) {
  if (!nodeId) return;
  selectedNodeId = nodeId;
  renderCanvas();
  hydrateCanvasControls();
}

function redrawWires() {
  const wires = $("canvasWires");
  if (!wires || !workflow) return;
  wires.innerHTML = normalizeConnections(workflow.connections).map((connection) => renderWire(connection, workflow.nodes)).join("");
}

function moveNode(nodeId, x, y) {
  const node = workflow.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  node.x = Math.max(8, Math.round(x));
  node.y = Math.max(8, Math.round(y));
  const element = document.querySelector(`.workflowNode[data-node-id="${CSS.escape(nodeId)}"]`);
  if (element instanceof HTMLElement) {
    element.style.left = `${node.x}px`;
    element.style.top = `${node.y}px`;
  }
  redrawWires();
}

function isNodeControl(target) {
  return Boolean(target.closest("input, textarea, select, button, audio, a, label, .port, .nodeActions"));
}

function renderWorkflow() {
  workflow.defaults ||= {};
  workflow.merge ||= { enabled: true };
  workflow.merge.bgm ||= {};
  workflow.merge.sfx ||= [];
  workflow.roles ||= [];
  workflow.lines ||= [];
  workflow.nodes = normalizeNodes(workflow.nodes);
  workflow.connections = normalizeConnections(workflow.connections);

  renderCanvas();

  optionList($("voiceSelect"), voices);
  optionList($("engineSelect"), engines);

  setFieldValue("projectName", workflow.name || "mimo-dialogue-demo");
  setFieldValue("outputDir", workflow.output_dir || "outputs/demo");
  setFieldValue("mergeFile", workflow.merge.output || "dialogue.wav");
  setFieldValue("contextInput", workflow.defaults.context || "");
  setFieldValue("engineSelect", workflow.defaults.engine || "preset");
  setFieldValue("voiceSelect", workflow.defaults.voice || "冰糖");
  setFieldValue("pauseMs", workflow.defaults.pause_ms ?? 350);
  setFieldValue("sampleRate", workflow.merge.sample_rate || 44100);
  setFieldValue("channels", workflow.merge.channels || 2);
  setFieldValue("bgmPath", workflow.merge.bgm.path || "");
  setFieldValue("bgmVolume", workflow.merge.bgm.volume ?? 0.28);
  setFieldValue("bgmFadeIn", workflow.merge.bgm.fade_in_ms ?? 1200);
  setFieldValue("bgmFadeOut", workflow.merge.bgm.fade_out_ms ?? 1800);
  setFieldChecked("bgmLoop", workflow.merge.bgm.loop ?? true);
  setFieldChecked("loudnessNormalize", workflow.merge.loudness_normalize);
  setFieldChecked("exportPackage", workflow.merge.export_package ?? true);
  const firstSfx = workflow.merge.sfx[0] || {};
  setFieldValue("sfxPath", firstSfx.path || "");
  setFieldValue("sfxStart", firstSfx.start_s ?? 0);
  setFieldValue("sfxVolume", firstSfx.volume ?? 0.8);

  renderRoles();
  renderLines();
  renderTimeline();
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
        <label>Volume<input data-field="volume" type="number" min="0" max="2" step="0.05" value="${escapeAttr(line.volume ?? 1)}"></label>
        <label>Pan<input data-field="pan" type="number" min="-100" max="100" step="5" value="${escapeAttr(line.pan ?? 0)}"></label>
      </div>
      <div class="lineMeta lineMetaP2">
        <label>Fade In<input data-field="fade_in_ms" type="number" min="0" step="50" value="${escapeAttr(line.fade_in_ms ?? 0)}"></label>
        <label>Fade Out<input data-field="fade_out_ms" type="number" min="0" step="50" value="${escapeAttr(line.fade_out_ms ?? 0)}"></label>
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
  workflow.name = fieldValue("projectName", workflow.name || "mimo-dialogue-demo") || "mimo-dialogue-demo";
  workflow.output_dir = fieldValue("outputDir", workflow.output_dir || "outputs/demo") || "outputs/demo";
  workflow.defaults.context = fieldValue("contextInput", workflow.defaults.context || "");
  workflow.defaults.engine = fieldValue("engineSelect", workflow.defaults.engine || "preset");
  workflow.defaults.voice = fieldValue("voiceSelect", workflow.defaults.voice || "冰糖");
  workflow.defaults.pause_ms = fieldNumber("pauseMs", workflow.defaults.pause_ms ?? 0);
  workflow.merge.output = fieldValue("mergeFile", workflow.merge.output || "dialogue.wav") || "dialogue.wav";
  workflow.merge.sample_rate = fieldNumber("sampleRate", workflow.merge.sample_rate || 44100);
  workflow.merge.channels = fieldNumber("channels", workflow.merge.channels || 2);
  workflow.merge.bgm = {
    path: fieldValue("bgmPath", workflow.merge.bgm?.path || "").trim(),
    volume: fieldNumber("bgmVolume", workflow.merge.bgm?.volume ?? 0),
    fade_in_ms: fieldNumber("bgmFadeIn", workflow.merge.bgm?.fade_in_ms ?? 0),
    fade_out_ms: fieldNumber("bgmFadeOut", workflow.merge.bgm?.fade_out_ms ?? 0),
    loop: fieldChecked("bgmLoop", workflow.merge.bgm?.loop ?? true)
  };
  const sfxPath = fieldValue("sfxPath", workflow.merge.sfx?.[0]?.path || "").trim();
  workflow.merge.sfx = sfxPath
    ? [
        {
          path: sfxPath,
          start_s: fieldNumber("sfxStart", workflow.merge.sfx?.[0]?.start_s ?? 0),
          volume: fieldNumber("sfxVolume", workflow.merge.sfx?.[0]?.volume ?? 0.8),
          fade_in_ms: 0,
          fade_out_ms: 0,
          pan: 0
        }
      ]
    : [];
  workflow.merge.loudness_normalize = fieldChecked("loudnessNormalize", workflow.merge.loudness_normalize);
  workflow.merge.export_package = fieldChecked("exportPackage", workflow.merge.export_package ?? true);
  workflow.merge.enabled = true;
  workflow.merge.export_mp3 = true;
  workflow.merge.export_subtitles = true;
  $("lineCount").textContent = `${workflow.lines.length} lines`;
  renderEstimate();
  renderTimeline();
}

function collectWorkflow() {
  syncWorkflow();
  workflow.nodes = normalizeNodes(workflow.nodes);
  workflow.connections = normalizeConnections(workflow.connections);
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
    volume: line.volume === "" ? 1 : Number(line.volume ?? 1),
    fade_in_ms: line.fade_in_ms === "" ? 0 : Number(line.fade_in_ms ?? 0),
    fade_out_ms: line.fade_out_ms === "" ? 0 : Number(line.fade_out_ms ?? 0),
    pan: line.pan === "" ? 0 : Number(line.pan ?? 0),
    duration_s: Number(line.duration_s || 0),
    timeline_start_s: Number(line.timeline_start_s || 0),
    timeline_end_s: Number(line.timeline_end_s || 0),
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

async function previewMix() {
  await saveWorkflow();
  const res = await fetch("/api/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectWorkflow())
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
    setResultHtml(renderExports(data.result.exports));
    if (data.result.exports.mp3 || data.result.exports.wav) {
      $("previewAudio").src = mediaUrl(data.result.exports.mp3 || data.result.exports.wav);
    }
    applyTimelineResult(data.result.exports.timeline || []);
  } else if (data.result?.merged) {
    setResultText(data.result.merged);
    $("previewAudio").src = mediaUrl(data.result.merged);
  } else if (data.result?.segment) {
    setResultText(data.result.segment);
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
    setResultText(data.error);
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
    volume: 1,
    fade_in_ms: 0,
    fade_out_ms: 0,
    pan: 0,
    duration_s: 0,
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
    volume: 1,
    fade_in_ms: 0,
    fade_out_ms: 0,
    pan: 0,
    duration_s: 0,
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

function applyTimelineResult(timeline) {
  if (!Array.isArray(timeline)) return;
  timeline.forEach((entry) => {
    const index = Number(entry.index) - 1;
    if (!workflow.lines[index]) return;
    workflow.lines[index].duration_s = Number(entry.duration_s || 0);
    workflow.lines[index].timeline_start_s = Number(entry.start_s || 0);
    workflow.lines[index].timeline_end_s = Number(entry.end_s || 0);
  });
  renderTimeline();
}

function lineDuration(line) {
  const known = Number(line.duration_s || 0);
  if (known > 0) return known;
  const chars = countChars(line.text || "");
  return Math.max(chars / 5.2, 1.2);
}

function linePause(line) {
  if (line.pause_ms !== "" && line.pause_ms != null) return Number(line.pause_ms || 0) / 1000;
  return Number(workflow.defaults?.pause_ms || 0) / 1000;
}

function renderTimeline() {
  const target = $("timelineTrack");
  if (!target || !workflow) return;
  let cursor = 0;
  const entries = (workflow.lines || []).map((line, index) => {
    const start = Number(line.timeline_start_s || cursor);
    const duration = lineDuration(line);
    const end = Number(line.timeline_end_s || start + duration);
    const pause = linePause(line);
    cursor = end + pause;
    return { line, index, start, duration, end, pause };
  });
  const total = Math.max(...entries.map((entry) => entry.end + entry.pause), 1);
  target.innerHTML =
    entries
      .map((entry) => {
        const left = (entry.start / total) * 100;
        const width = Math.max((entry.duration / total) * 100, 4);
        const pauseWidth = Math.max((entry.pause / total) * 100, 0);
        return `
          <div class="timelineClip ${entry.line.locked ? "isLocked" : ""}" style="left:${left}%;width:${width}%">
            <strong>${escapeHtml(entry.line.speaker || `Line ${entry.index + 1}`)}</strong>
            <span>${entry.duration.toFixed(1)}s · ${entry.line.pause_ms || workflow.defaults.pause_ms || 0}ms</span>
          </div>
          ${
            pauseWidth > 0
              ? `<div class="timelinePause" style="left:${left + width}%;width:${pauseWidth}%"></div>`
              : ""
          }
        `;
      })
      .join("") || `<p class="emptyText">Generate clips to see the timeline.</p>`;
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

function setResultHtml(value) {
  const target = $("resultPath");
  if (target) target.innerHTML = value;
}

function setResultText(value) {
  const target = $("resultPath");
  if (target) target.textContent = value;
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

const globalFieldIds = [
  "projectName",
  "outputDir",
  "mergeFile",
  "contextInput",
  "engineSelect",
  "voiceSelect",
  "pauseMs",
  "sampleRate",
  "channels",
  "bgmPath",
  "bgmVolume",
  "bgmFadeIn",
  "bgmFadeOut",
  "bgmLoop",
  "sfxPath",
  "sfxStart",
  "sfxVolume",
  "loudnessNormalize",
  "exportPackage"
];

function bindGlobalFields() {
  globalFieldIds.forEach((id) => {
    const field = $(id);
    if (!field || field.dataset.bound === "true") return;
    field.addEventListener("input", syncWorkflow);
    field.addEventListener("change", syncWorkflow);
    field.dataset.bound = "true";
  });
}

bindGlobalFields();

$("saveBtn").addEventListener("click", () => saveWorkflow().catch(showError));
$("saveProjectBtn").addEventListener("click", () => saveProject().catch(showError));
$("runBtn").addEventListener("click", () => runWorkflow().catch(showError));
$("previewBtn").addEventListener("click", () => previewMix().catch(showError));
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
  const addType = target.dataset.nodeAdd;
  if (addType && selectedNodeId) {
    addNodeFrom(selectedNodeId, addType);
    return;
  }
  const deleteId = target.dataset.nodeDelete;
  if (deleteId) {
    deleteNode(deleteId);
    return;
  }
  const node = target.closest(".workflowNode");
  if (node instanceof HTMLElement && !isNodeControl(target)) {
    if (suppressNextNodeClick) {
      suppressNextNodeClick = false;
      return;
    }
    selectNode(node.dataset.nodeId);
    return;
  }
  if (target.closest(".infiniteCanvas") && selectedNodeId) {
    selectedNodeId = null;
    renderCanvas();
    hydrateCanvasControls();
    return;
  }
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

document.addEventListener("pointerdown", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement) || isNodeControl(target)) return;
  const nodeElement = target.closest(".workflowNode");
  if (!(nodeElement instanceof HTMLElement)) return;
  const nodeId = nodeElement.dataset.nodeId;
  const node = workflow?.nodes?.find((item) => item.id === nodeId);
  if (!node) return;
  dragState = {
    nodeId,
    startX: event.clientX,
    startY: event.clientY,
    originX: node.x,
    originY: node.y,
    moved: false
  };
  nodeElement.setPointerCapture?.(event.pointerId);
});

document.addEventListener("pointermove", (event) => {
  if (!dragState) return;
  const dx = event.clientX - dragState.startX;
  const dy = event.clientY - dragState.startY;
  if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
  dragState.moved = true;
  moveNode(dragState.nodeId, dragState.originX + dx, dragState.originY + dy);
});

document.addEventListener("pointerup", () => {
  if (!dragState) return;
  suppressNextNodeClick = dragState.moved;
  if (dragState.moved) {
    selectedNodeId = dragState.nodeId;
    syncWorkflow();
  }
  dragState = null;
});

Promise.all([loadWorkflow(), loadHealth(), loadProjects(), loadHistory()])
  .then(pollStatus)
  .catch(showError);
