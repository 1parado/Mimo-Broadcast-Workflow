const voices = ["冰糖", "茉莉", "苏打", "白桦", "Mia", "Chloe", "Milo", "Dean"];
const engines = [
  ["preset", "预置音色"],
  ["voicedesign", "音色设计"],
  ["voiceclone", "音色克隆"]
];

let workflow = null;
let polling = null;
let lastStatus = {};
let selectedNodeId = null;
let selectedNodeIds = new Set();
let dragState = null;
let suppressNextNodeClick = false;
let undoStack = [];
let redoStack = [];
let inspectorSnapshot = null;
let canvasMode = "select";
let canvasPan = { x: 0, y: 0 };
let canvasDragState = null;
let selectionState = null;
let clipboardNodes = [];

const $ = (id) => document.getElementById(id);

function setFieldValue(id, value) {
  const field = $(id);
  if (field) field.value = value;
}

function setFieldChecked(id, value) {
  const field = $(id);
  if (field) field.checked = Boolean(value);
}

function t(key) {
  const text = String(key || "");
  const lineRunning = text.match(/^line (\d+) running$/);
  if (lineRunning) return `第 ${lineRunning[1]} 行运行中`;
  const labels = {
    idle: "空闲",
    dirty: "已修改",
    running: "运行中",
    completed: "已完成",
    failed: "失败",
    skipped: "已跳过",
    draft: "草稿",
    "preview completed": "预览完成",
    "preview running": "预览中",
    lines: "台词",
    cast: "角色",
    clips: "片段",
    audio: "音频",
    package: "项目包",
    subtitles: "字幕",
    any: "任意",
    terminal: "终点",
    none: "无",
    preview: "预览",
    full: "完整运行",
    line: "单句"
  };
  return labels[text] || text;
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

const nodeRegistry = {
  script: {
    tag: "文本",
    sub: "输入",
    tone: "amber",
    title: "文本节点",
    body: "承载配音文本并输出文本内容。",
    width: 280,
    singleton: false,
    inputs: [],
    outputs: [{ name: "lines", type: "lines" }],
    params: [{ key: "lineCount", label: "台词数量", type: "readonly" }]
  },
  roles: {
    tag: "音色",
    sub: "声音",
    tone: "green",
    title: "音色节点",
    body: "选择配音音色、语速和情绪。",
    width: 280,
    singleton: false,
    inputs: [{ name: "lines", type: "lines", required: true }],
    outputs: [{ name: "cast", type: "cast" }],
    params: [{ key: "roleCount", label: "音色配置", type: "readonly" }]
  },
  tts: {
    tag: "MiMo V2.5",
    sub: "生成",
    tone: "blue",
    title: "配音节点",
    body: "调用 MiMo 将文本生成音频。",
    width: 340,
    inputs: [{ name: "cast", type: "cast", required: true }],
    outputs: [{ name: "clips", type: "clips" }],
    params: [
      { key: "engine", label: "引擎", type: "select", options: engines, fallback: "preset" },
      { key: "voice", label: "音色", type: "select", options: voices, fallback: "冰糖" },
      { key: "context", label: "导演提示", type: "textarea", fallback: "" },
      { key: "line_index", label: "台词序号", type: "number", fallback: 1, min: 1, step: 1 }
    ]
  },
  merge: {
    tag: "预览",
    sub: "试听",
    tone: "violet",
    title: "音频预览节点",
    body: "试听配音节点生成的音频。",
    width: 300,
    inputs: [{ name: "clips", type: "clips", required: true }],
    outputs: [{ name: "audio", type: "audio" }],
    params: [{ key: "lastOutput", label: "最近音频", type: "readonly" }]
  },
  subtitle: {
    tag: "字幕",
    sub: "字幕文件",
    tone: "cyan",
    title: "字幕导出",
    body: "根据片段时长输出 SRT 和 VTT。",
    width: 260,
    inputs: [{ name: "mix", type: "audio", required: true }],
    outputs: [{ name: "subtitles", type: "subtitles" }],
    params: [{ key: "enabled", label: "导出字幕", type: "checkbox", fallback: true }]
  },
  export: {
    tag: "导出",
    sub: "下载",
    tone: "rose",
    title: "导出节点",
    body: "下载或保存生成的音频。",
    width: 260,
    inputs: [{ name: "audio", type: "audio", required: true }],
    outputs: [{ name: "package", type: "package" }],
    params: [
      { key: "output", label: "输出文件", type: "text", fallback: "dialogue.wav" },
      { key: "export_mp3", label: "导出 MP3", type: "checkbox", fallback: true },
      { key: "export_package", label: "打包项目", type: "checkbox", fallback: true }
    ]
  },
  result: {
    tag: "预览",
    sub: "试听",
    tone: "rose",
    title: "音频预览节点",
    body: "试听配音节点生成的音频。",
    width: 260,
    singleton: false,
    inputs: [{ name: "clips", type: "clips", required: true }],
    outputs: [{ name: "audio", type: "audio" }],
    params: [{ key: "lastOutput", label: "最近输出", type: "readonly" }]
  },
  custom: {
    tag: "节点",
    sub: "草稿",
    tone: "cyan",
    title: "新节点",
    body: "待配置的工作流节点。",
    width: 260,
    inputs: [{ name: "in", type: "any", required: false }],
    outputs: [{ name: "out", type: "any" }],
    params: [
      { key: "title", label: "标题", type: "text", fallback: "新节点" },
      { key: "body", label: "描述", type: "textarea", fallback: "待配置的工作流节点。" }
    ]
  }
};

const nodeTypes = nodeRegistry;
const addableNodeTypes = ["script", "roles", "tts", "result", "export"];
const executableNodeTypes = new Set(["script", "roles", "tts", "merge", "subtitle", "export", "result"]);

function defaultWorkflowNodes() {
  return [
    { id: "script", type: "script", x: 58, y: 116 },
    { id: "roles", type: "roles", x: 372, y: 220 },
    { id: "tts", type: "tts", x: 780, y: 76 },
    { id: "result", type: "result", x: 1120, y: 118 },
    { id: "export", type: "export", x: 1450, y: 118 }
  ];
}

function defaultWorkflowConnections() {
  return [
    { from: "script", to: "roles" },
    { from: "roles", to: "tts" },
    { from: "tts", to: "result" },
    { from: "result", to: "export" }
  ];
}

function cloneWorkflow(value = workflow) {
  return JSON.parse(JSON.stringify(value || {}));
}

function pushUndo() {
  if (!workflow) return;
  undoStack.push(cloneWorkflow());
  undoStack = undoStack.slice(-30);
  redoStack = [];
}

function restoreWorkflow(snapshot) {
  if (!snapshot) return;
  workflow = cloneWorkflow(snapshot);
  renderWorkflow();
}

function undoCanvas() {
  if (!undoStack.length) return;
  redoStack.push(cloneWorkflow());
  restoreWorkflow(undoStack.pop());
}

function redoCanvas() {
  if (!redoStack.length) return;
  undoStack.push(cloneWorkflow());
  restoreWorkflow(redoStack.pop());
}

function defaultNodeParams(type) {
  if (!workflow) return {};
  if (type === "tts") {
    return {
      engine: workflow.defaults?.engine || "preset",
      voice: workflow.defaults?.voice || "冰糖",
      context: workflow.defaults?.context || "",
      line_index: 1
    };
  }
  if (type === "merge") {
    return {
      pause_ms: workflow.defaults?.pause_ms ?? 350,
      sample_rate: workflow.merge?.sample_rate || 44100,
      channels: workflow.merge?.channels || 2
    };
  }
  if (type === "subtitle") return { enabled: workflow.merge?.export_subtitles ?? true };
  if (type === "export") {
    return {
      output: workflow.merge?.output || "dialogue.wav",
      export_mp3: workflow.merge?.export_mp3 ?? true,
      export_package: workflow.merge?.export_package ?? true
    };
  }
  if (type === "custom") return { title: "新节点", body: "待配置的工作流节点。" };
  return {};
}

function normalizeNodeParams(node) {
  return { ...defaultNodeParams(node.type), ...(node.params || {}) };
}

function applyCanvasPan() {
  const world = $("canvasWorld");
  const viewport = document.querySelector(".canvasViewport");
  if (world) {
    world.style.setProperty("--pan-x", `${canvasPan.x}px`);
    world.style.setProperty("--pan-y", `${canvasPan.y}px`);
  }
  if (viewport) viewport.classList.toggle("isPanning", canvasMode === "pan");
}

function viewportPoint(event) {
  const viewport = document.querySelector(".canvasViewport");
  const rect = viewport.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function worldPoint(event) {
  const point = viewportPoint(event);
  return { x: point.x - canvasPan.x, y: point.y - canvasPan.y };
}

function setCanvasMode(mode) {
  canvasMode = mode === "pan" ? "pan" : "select";
  applyCanvasPan();
}

function resetCanvasView() {
  canvasPan = { x: 0, y: 0 };
  applyCanvasPan();
}

function clampNodeScale(value) {
  const scale = Number(value || 1);
  return Math.min(Math.max(scale, 0.65), 1.8);
}

function scaleSelectedNodes(factor, absolute = null) {
  if (!workflow?.nodes?.length) return;
  const ids = selectedNodeIds.size ? [...selectedNodeIds] : selectedNodeId ? [selectedNodeId] : [];
  if (!ids.length) return;
  pushUndo();
  workflow.nodes.forEach((node) => {
    if (!ids.includes(node.id)) return;
    node.scale = absolute == null ? clampNodeScale((node.scale || 1) * factor) : clampNodeScale(absolute);
    node.dirty = true;
  });
  renderCanvas();
  syncWorkflow({ skipRender: true });
}

function deleteSelectedNodes() {
  const ids = selectedNodeIds.size ? [...selectedNodeIds] : selectedNodeId ? [selectedNodeId] : [];
  if (!ids.length || !workflow?.nodes?.length) return;
  pushUndo();
  workflow.nodes = workflow.nodes.filter((node) => !ids.includes(node.id));
  workflow.connections = workflow.connections.filter((connection) => !ids.includes(connection.from) && !ids.includes(connection.to));
  setSelectedNodes([], null);
  renderCanvas();
  syncWorkflow({ skipRender: true });
}

function copySelectedNodes() {
  const ids = selectedNodeIds.size ? [...selectedNodeIds] : selectedNodeId ? [selectedNodeId] : [];
  clipboardNodes = workflow.nodes.filter((node) => ids.includes(node.id)).map((node) => cloneWorkflow(node));
}

function pasteNodes() {
  if (!clipboardNodes.length || !workflow) return;
  pushUndo();
  const idMap = new Map();
  const stamp = Date.now().toString(36);
  const pasted = clipboardNodes.map((node, index) => {
    const id = `${node.type}-${stamp}-${index + 1}`;
    idMap.set(node.id, id);
    return {
      ...cloneWorkflow(node),
      id,
      x: Number(node.x || 0) + 44,
      y: Number(node.y || 0) + 44,
      status: "idle",
      dirty: true
    };
  });
  workflow.nodes.push(...pasted);
  const copiedIds = new Set(clipboardNodes.map((node) => node.id));
  const copiedConnections = (workflow.connections || [])
    .filter((connection) => copiedIds.has(connection.from) && copiedIds.has(connection.to))
    .map((connection) => ({
      ...connection,
      from: idMap.get(connection.from),
      to: idMap.get(connection.to)
    }));
  workflow.connections.push(...copiedConnections);
  setSelectedNodes(pasted.map((node) => node.id), pasted[0]?.id || null);
  renderCanvas();
  syncWorkflow({ skipRender: true });
}

function moveSelectedBy(dx, dy) {
  const ids = selectedNodeIds.size ? [...selectedNodeIds] : selectedNodeId ? [selectedNodeId] : [];
  if (!ids.length) return;
  pushUndo();
  workflow.nodes.forEach((node) => {
    if (!ids.includes(node.id)) return;
    node.x = Math.max(8, Math.round(node.x + dx));
    node.y = Math.max(8, Math.round(node.y + dy));
    node.dirty = true;
  });
  renderCanvas();
  syncWorkflow({ skipRender: true });
}

function nodeBounds(node) {
  const meta = nodeTypes[node.type] || nodeTypes.custom;
  const scale = Number(node.scale || 1);
  return {
    left: node.x,
    top: node.y,
    right: node.x + (meta.width || 260) * scale,
    bottom: node.y + 170 * scale
  };
}

function intersects(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

function setSelectedNodes(ids, primary = ids[0] || null) {
  selectedNodeIds = new Set(ids);
  selectedNodeId = primary;
}

function toggleSelectedNode(id) {
  if (selectedNodeIds.has(id)) {
    selectedNodeIds.delete(id);
    selectedNodeId = selectedNodeIds.values().next().value || null;
  } else {
    selectedNodeIds.add(id);
    selectedNodeId = id;
  }
}

function updateSelectionBox(current) {
  const box = $("selectionBox");
  if (!box || !selectionState) return;
  const left = Math.min(selectionState.origin.x, current.x);
  const top = Math.min(selectionState.origin.y, current.y);
  const width = Math.abs(current.x - selectionState.origin.x);
  const height = Math.abs(current.y - selectionState.origin.y);
  Object.assign(box.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`
  });
  box.hidden = false;
  if (selectionState.moved) {
    const rect = { left, top, right: left + width, bottom: top + height };
    const ids = workflow.nodes.filter((node) => intersects(nodeBounds(node), rect)).map((node) => node.id);
    setSelectedNodes(ids, ids[ids.length - 1] || null);
    renderCanvas();
  }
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
    scale: clampNodeScale(node.scale ?? 1),
    title: node.title || "",
    body: node.body || "",
    params: normalizeNodeParams(node),
    status: node.status || "idle",
    dirty: Boolean(node.dirty)
  }));
}

function normalizeConnections(connections) {
  if (!Array.isArray(connections) || !connections.length) return defaultWorkflowConnections();
  return connections
    .filter((connection) => connection && connection.from && connection.to)
    .map((connection) => ({
      from: String(connection.from),
      to: String(connection.to),
      from_port: connection.from_port || "out",
      to_port: connection.to_port || "in"
    }));
}

function outputTypes(node) {
  return (nodeTypes[node.type]?.outputs || []).map((port) => port.type);
}

function inputTypes(node) {
  return (nodeTypes[node.type]?.inputs || []).map((port) => port.type);
}

function portsCompatible(from, to) {
  const outs = outputTypes(from);
  const ins = inputTypes(to);
  return outs.includes("any") || ins.includes("any") || outs.some((type) => ins.includes(type));
}

function incomingConnections(nodeId) {
  return (workflow.connections || []).filter((connection) => connection.to === nodeId);
}

function outgoingConnections(nodeId) {
  return (workflow.connections || []).filter((connection) => connection.from === nodeId);
}

function downstreamNodeIds(nodeId) {
  const seen = new Set();
  const queue = [nodeId];
  while (queue.length) {
    const current = queue.shift();
    outgoingConnections(current).forEach((connection) => {
      if (!seen.has(connection.to)) {
        seen.add(connection.to);
        queue.push(connection.to);
      }
    });
  }
  seen.delete(nodeId);
  return [...seen];
}

function markDownstreamDirty(nodeId) {
  if (!nodeId) return;
  const ids = downstreamNodeIds(nodeId);
  workflow.nodes.forEach((node) => {
    if (ids.includes(node.id)) {
      node.dirty = true;
      if (node.status === "completed") node.status = "idle";
    }
  });
}

function validateGraph() {
  if (!workflow) return [];
  const issues = [];
  const nodes = normalizeNodes(workflow.nodes);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ids = new Set();
  nodes.forEach((node) => {
    if (ids.has(node.id)) issues.push(`节点编号重复：${node.id}`);
    ids.add(node.id);
    if (!nodeTypes[node.type]) issues.push(`${node.id} 使用了未知类型 ${node.type}。`);
  });

  Object.entries(nodeTypes).forEach(([type, meta]) => {
    if (!meta.singleton) return;
    const count = nodes.filter((node) => node.type === type).length;
    if (count > 1) issues.push(`${meta.title} 只能出现一次。`);
  });

  (workflow.connections || []).forEach((connection) => {
    const from = byId.get(connection.from);
    const to = byId.get(connection.to);
    if (!from || !to) {
      issues.push(`连接 ${connection.from} -> ${connection.to} 指向不存在的节点。`);
      return;
    }
    if (from.id === to.id) {
      issues.push(`${from.id} 不能连接到自身。`);
      return;
    }
    if (!portsCompatible(from, to)) {
      issues.push(`${from.id}（${outputTypes(from).map(t).join("/") || t("none")}）不能连接到 ${to.id}（${inputTypes(to).map(t).join("/") || t("none")}）。`);
    }
  });

  nodes.forEach((node) => {
    const requiredInputs = (nodeTypes[node.type]?.inputs || []).filter((port) => port.required);
    requiredInputs.forEach((port) => {
      const hasInput = incomingConnections(node.id).some((connection) => {
        const from = byId.get(connection.from);
        return from && (outputTypes(from).includes(port.type) || outputTypes(from).includes("any"));
      });
      if (!hasInput) issues.push(`${nodeTypes[node.type].title} 需要 ${t(port.type)} 输入。`);
    });
  });

  const visiting = new Set();
  const visited = new Set();
  const visit = (nodeId) => {
    if (visiting.has(nodeId)) {
      issues.push(`检测到循环连接：${nodeId}。`);
      return;
    }
    if (visited.has(nodeId)) return;
    visiting.add(nodeId);
    outgoingConnections(nodeId).forEach((connection) => visit(connection.to));
    visiting.delete(nodeId);
    visited.add(nodeId);
  };
  nodes.forEach((node) => visit(node.id));

  const roots = nodes.filter((node) => incomingConnections(node.id).length === 0);
  const reachable = new Set();
  roots.forEach((root) => {
    reachable.add(root.id);
    downstreamNodeIds(root.id).forEach((id) => reachable.add(id));
  });
  nodes.forEach((node) => {
    if (!reachable.has(node.id)) issues.push(`${node.id} 不可达。`);
  });
  return [...new Set(issues)];
}

function renderCanvas() {
  const wrap = $("canvasNodes");
  const wires = $("canvasWires");
  if (!wrap || !wires || !workflow) return;
  const nodes = normalizeNodes(workflow.nodes);
  workflow.nodes = nodes;
  workflow.connections = normalizeConnections(workflow.connections);
  if (selectedNodeId && !nodes.some((node) => node.id === selectedNodeId)) selectedNodeId = null;
  selectedNodeIds = new Set([...selectedNodeIds].filter((id) => nodes.some((node) => node.id === id)));
  if (selectedNodeId && !selectedNodeIds.has(selectedNodeId)) selectedNodeIds.add(selectedNodeId);
  wrap.innerHTML = nodes.map(renderNode).join("");
  wires.innerHTML = workflow.connections.map((connection) => renderWire(connection, nodes)).join("");
  applyCanvasPan();
  renderNodeInspector();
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
  const scale = clampNodeScale(node.scale || 1);
  const statusClass = node.status ? `is${node.status[0].toUpperCase()}${node.status.slice(1)}` : "";
  const selectedClass = selectedNodeId === node.id ? "isSelected" : selectedNodeIds.has(node.id) ? "isMultiSelected" : "";
  return `
    <article class="node workflowNode ${selectedClass} ${node.dirty ? "isDirty" : ""} ${statusClass}" data-node-id="${escapeAttr(node.id)}" data-node-type="${escapeAttr(node.type)}" style="left:${node.x}px;top:${node.y}px;width:${width}px;--node-scale:${scale}">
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
        <label>引擎<select id="engineSelect" name="engineSelect"></select></label>
        <label>音色<select id="voiceSelect" name="voiceSelect"></select></label>
      </div>
      <label>导演提示<textarea id="contextInput" name="contextInput" spellcheck="false"></textarea></label>
      ${renderNodeMeta(node)}
    `;
  }
  if (node.type === "merge" && node.id === "merge") {
    return `
      <div class="grid3">
        <label>停顿<input id="pauseMs" name="pauseMs" type="number" min="0" step="50" /></label>
        <label>采样率<input id="sampleRate" name="sampleRate" type="number" min="8000" step="1000" /></label>
        <label>声道<select id="channels" name="channels"><option value="1">1</option><option value="2">2</option></select></label>
      </div>
      ${renderNodeMeta(node)}
    `;
  }
  if (node.type === "result" && node.id === "result") {
    return `<strong>${escapeHtml(title)}</strong><p id="resultPath">${escapeHtml(body || "等待生成。")}</p>${renderNodeMeta(node)}`;
  }
  return `<strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p>${renderNodeMeta(node)}`;
}

function renderNodeMeta(node) {
  const status = node.status || "idle";
  const outputs = (nodeTypes[node.type]?.outputs || []).map((port) => t(port.type)).join("、") || t("terminal");
  const scale = Math.round(clampNodeScale(node.scale || 1) * 100);
  return `
    <div class="nodeMetaLine">
      <span>${escapeHtml(t(status))}</span>
      ${node.dirty ? `<span>${t("dirty")}</span>` : ""}
      <span>${scale}%</span>
      <span>${escapeHtml(outputs)}</span>
    </div>
  `;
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
  const fromScale = Number(from.scale || 1);
  const toScale = Number(to.scale || 1);
  const x1 = from.x + (fromMeta.width || 260) * fromScale;
  const y1 = from.y + 82 * fromScale;
  const x2 = to.x;
  const y2 = to.y + 82 * toScale;
  const mid = Math.max(80, Math.abs(x2 - x1) * 0.5);
  return `<path d="M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}" />`;
}

function selectedNode() {
  return workflow?.nodes?.find((node) => node.id === selectedNodeId) || workflow?.nodes?.[0] || null;
}

function renderNodeInspector() {
  const inspector = $("nodeInspector");
  if (!inspector || !workflow) return;
  const node = selectedNode();
  const issues = validateGraph();
  if (!node) {
    inspector.innerHTML = `<div class="inspectorHead"><div><strong>图结构</strong><span>没有节点</span></div></div>${renderValidation(issues)}`;
    return;
  }
  const meta = nodeTypes[node.type] || nodeTypes.custom;
  const inputText = (meta.inputs || []).map((port) => `${port.name}:${t(port.type)}`).join("、") || t("none");
  const outputText = (meta.outputs || []).map((port) => `${port.name}:${t(port.type)}`).join("、") || t("none");
  inspector.innerHTML = `
    <div class="inspectorHead">
      <div>
        <strong>${escapeHtml(meta.title)}</strong>
        <span>${escapeHtml(node.id)} · ${escapeHtml(node.type)}</span>
      </div>
      <button class="iconButton" type="button" data-node-close aria-label="关闭检查器">×</button>
    </div>
    <div class="portList">输入：${escapeHtml(inputText)}</div>
    <div class="portList">输出：${escapeHtml(outputText)}</div>
    <div class="nodeStatus">状态：${escapeHtml(t(node.status || "idle"))}${node.dirty ? ` · ${t("dirty")}` : ""}</div>
    <div class="inspectorActions">
      <button type="button" data-node-run="${escapeAttr(node.id)}">运行节点</button>
      <button type="button" data-node-run-downstream="${escapeAttr(node.id)}">运行下游</button>
      <button type="button" data-graph-undo>撤销</button>
      <button type="button" data-graph-redo>重做</button>
    </div>
    <button class="graphButton" type="button" data-graph-validate>验证图结构</button>
    <div class="inspectorFields">${renderInspectorFields(node, meta)}</div>
    ${renderValidation(issues)}
  `;
  bindInspectorFields(node);
}

function renderValidation(issues) {
  if (!issues.length) return `<div class="validationList"><div class="ok">图结构有效</div></div>`;
  return `<div class="validationList">${issues.map((issue) => `<div>${escapeHtml(issue)}</div>`).join("")}</div>`;
}

function renderInspectorFields(node, meta) {
  const params = normalizeNodeParams(node);
  const fields = meta.params || [];
  if (!fields.length) return `<p class="emptyText">此节点没有可编辑参数。</p>`;
  return fields
    .map((field) => {
      const value = params[field.key] ?? field.fallback ?? "";
      if (field.type === "readonly") {
        const computed = inspectorReadonlyValue(node, field.key);
        return `<label>${escapeHtml(field.label)}<input value="${escapeAttr(computed)}" readonly /></label>`;
      }
      if (field.type === "textarea") {
        return `<label>${escapeHtml(field.label)}<textarea data-param="${escapeAttr(field.key)}" spellcheck="false">${escapeHtml(value)}</textarea></label>`;
      }
      if (field.type === "select") {
        const options = (field.options || []).map((item) => {
          const optionValue = Array.isArray(item) ? item[0] : item;
          const label = Array.isArray(item) ? item[1] : item;
          return `<option value="${escapeAttr(optionValue)}"${String(optionValue) === String(value) ? " selected" : ""}>${escapeHtml(label)}</option>`;
        });
        return `<label>${escapeHtml(field.label)}<select data-param="${escapeAttr(field.key)}">${options.join("")}</select></label>`;
      }
      if (field.type === "checkbox") {
        return `<label class="inlineCheck"><input data-param="${escapeAttr(field.key)}" type="checkbox" ${value ? "checked" : ""} /> ${escapeHtml(field.label)}</label>`;
      }
      const attrs = [
        `data-param="${escapeAttr(field.key)}"`,
        `type="${field.type === "number" ? "number" : "text"}"`,
        `value="${escapeAttr(value)}"`
      ];
      if (field.min != null) attrs.push(`min="${escapeAttr(field.min)}"`);
      if (field.step != null) attrs.push(`step="${escapeAttr(field.step)}"`);
      return `<label>${escapeHtml(field.label)}<input ${attrs.join(" ")} /></label>`;
    })
    .join("");
}

function inspectorReadonlyValue(node, key) {
  if (key === "lineCount") return `${workflow.lines?.length || 0}`;
  if (key === "roleCount") return `${workflow.roles?.length || 0}`;
  if (key === "lastOutput") return workflow.merge?.output || "dialogue.wav";
  return node.params?.[key] || "";
}

function bindInspectorFields(node) {
  document.querySelectorAll("#nodeInspector [data-param]").forEach((field) => {
    field.addEventListener("focus", () => {
      inspectorSnapshot = inspectorSnapshot || cloneWorkflow();
    });
    const update = () => {
      if (!inspectorSnapshot) inspectorSnapshot = cloneWorkflow();
      const current = workflow.nodes.find((item) => item.id === node.id);
      if (!current) return;
      current.params ||= {};
      const key = field.dataset.param;
      if (field.type === "checkbox") current.params[key] = field.checked;
      else if (field.type === "number") current.params[key] = Number(field.value || 0);
      else current.params[key] = field.value;
      applyNodeParams(current);
      current.dirty = true;
      markDownstreamDirty(current.id);
      syncWorkflow({ skipRender: true });
    };
    field.addEventListener("input", update);
    field.addEventListener("change", update);
    field.addEventListener("blur", () => {
      if (inspectorSnapshot) {
        undoStack.push(inspectorSnapshot);
        undoStack = undoStack.slice(-30);
        redoStack = [];
        inspectorSnapshot = null;
      }
    });
  });
}

function applyNodeParams(node) {
  const params = normalizeNodeParams(node);
  if (node.type === "tts") {
    workflow.defaults.engine = params.engine || workflow.defaults.engine || "preset";
    workflow.defaults.voice = params.voice || workflow.defaults.voice || "冰糖";
    workflow.defaults.context = params.context ?? workflow.defaults.context ?? "";
    setFieldValue("engineSelect", workflow.defaults.engine);
    setFieldValue("voiceSelect", workflow.defaults.voice);
    setFieldValue("contextInput", workflow.defaults.context);
  }
  if (node.type === "merge") {
    workflow.defaults.pause_ms = Number(params.pause_ms ?? workflow.defaults.pause_ms ?? 350);
    workflow.merge.sample_rate = Number(params.sample_rate || workflow.merge.sample_rate || 44100);
    workflow.merge.channels = Number(params.channels || workflow.merge.channels || 2);
    setFieldValue("pauseMs", workflow.defaults.pause_ms);
    setFieldValue("sampleRate", workflow.merge.sample_rate);
    setFieldValue("channels", workflow.merge.channels);
  }
  if (node.type === "subtitle") {
    workflow.merge.export_subtitles = Boolean(params.enabled);
  }
  if (node.type === "export") {
    workflow.merge.output = params.output || workflow.merge.output || "dialogue.wav";
    workflow.merge.export_mp3 = Boolean(params.export_mp3);
    workflow.merge.export_package = Boolean(params.export_package);
    setFieldValue("mergeFile", workflow.merge.output);
    setFieldChecked("exportPackage", workflow.merge.export_package);
  }
  if (node.type === "custom") {
    node.title = params.title || node.title || "新节点";
    node.body = params.body || node.body || "待配置的工作流节点。";
  }
}

function addNodeFrom(sourceId, type = "custom") {
  const source = workflow.nodes.find((node) => node.id === sourceId);
  if (!source) return;
  pushUndo();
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
    body: meta.body || "待配置的工作流节点。",
    params: defaultNodeParams(nodeType),
    status: "idle",
    dirty: true
  };
  workflow.nodes.push(newNode);
  workflow.connections.push({ from: sourceId, to: id });
  setSelectedNodes([id], id);
  markDownstreamDirty(id);
  renderCanvas();
  hydrateCanvasControls();
  syncWorkflow();
}

function deleteNode(nodeId) {
  const node = workflow.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  pushUndo();
  workflow.nodes = workflow.nodes.filter((item) => item.id !== nodeId);
  workflow.connections = workflow.connections.filter((connection) => connection.from !== nodeId && connection.to !== nodeId);
  selectedNodeIds.delete(nodeId);
  selectedNodeId = selectedNodeIds.values().next().value || null;
  renderCanvas();
  hydrateCanvasControls();
  syncWorkflow();
}

function selectNode(nodeId, additive = false) {
  if (!nodeId) return;
  if (additive) toggleSelectedNode(nodeId);
  else setSelectedNodes([nodeId], nodeId);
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

function moveSelectedNodes(origins, dx, dy) {
  origins.forEach((origin) => {
    const node = workflow.nodes.find((item) => item.id === origin.id);
    if (!node) return;
    node.x = Math.max(8, Math.round(origin.x + dx));
    node.y = Math.max(8, Math.round(origin.y + dy));
    const element = document.querySelector(`.workflowNode[data-node-id="${CSS.escape(node.id)}"]`);
    if (element instanceof HTMLElement) {
      element.style.left = `${node.x}px`;
      element.style.top = `${node.y}px`;
    }
  });
  redrawWires();
}

function isNodeControl(target) {
  return Boolean(target.closest("input, textarea, select, button, audio, a, label, .port, .nodeActions"));
}

function isTypingTarget(target) {
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

function ensureWorkflowGraph() {
  workflow.schema_version ||= 1;
  workflow.nodes = normalizeNodes(workflow.nodes);
  workflow.nodes = workflow.nodes.filter((node) => node.type !== "subtitle" && node.id !== "merge");
  const hasExport = workflow.nodes.some((node) => node.id === "export");
  if (!hasExport) {
    workflow.nodes.push({
      id: "export",
      type: "export",
      x: 1450,
      y: 118,
      title: "",
      body: "",
      params: defaultNodeParams("export"),
      status: "idle",
      dirty: false
    });
  }
  let resultNode = workflow.nodes.find((node) => node.id === "result");
  if (!resultNode) {
    resultNode = {
      id: "result",
      type: "result",
      x: 1120,
      y: 118,
      title: "",
      body: "",
      params: {},
      status: "idle",
      dirty: false
    };
    workflow.nodes.push(resultNode);
  }
  if (resultNode.x > 1280 || resultNode.x < 980) resultNode.x = 1120;
  const exportNode = workflow.nodes.find((node) => node.id === "export");
  if (exportNode && (exportNode.x < 1280 || exportNode.x > 1700)) exportNode.x = 1450;
  workflow.connections = normalizeConnections(workflow.connections);
  workflow.connections = workflow.connections.filter((connection) => connection.from !== "merge" && connection.to !== "merge");
  const required = [
    { from: "script", to: "roles" },
    { from: "roles", to: "tts" },
    { from: "tts", to: "result" },
    { from: "result", to: "export" }
  ];
  required.forEach((connection) => {
    const exists = workflow.connections.some((item) => item.from === connection.from && item.to === connection.to);
    if (!exists) workflow.connections.push({ ...connection, from_port: "out", to_port: "in" });
  });
}

function renderWorkflow() {
  workflow.defaults ||= {};
  workflow.merge ||= { enabled: true };
  workflow.merge.bgm ||= {};
  workflow.merge.sfx ||= [];
  workflow.roles ||= [];
  workflow.lines ||= [];
  ensureWorkflowGraph();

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
  hydrateWorkbench();

  renderRoles();
  renderLines();
  renderTimeline();
  syncWorkflow();
}

function renderRoles() {
  const wrap = $("rolesEditor");
  if (!wrap) return;
  wrap.innerHTML = "";
  workflow.roles.forEach((role, index) => {
    const item = document.createElement("article");
    item.className = "roleItem";
    item.innerHTML = `
      <div class="roleMeta">
        <label>名称<input data-field="name" value="${escapeAttr(role.name || "")}" autocomplete="off"></label>
        <label>音色<select data-field="voice">${voiceOptions(role.voice || "")}</select></label>
        <button class="deleteBtn" type="button">删除</button>
      </div>
      <label>角色提示<textarea data-field="context" spellcheck="false">${escapeHtml(role.context || "")}</textarea></label>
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
  if (!wrap) return;
  wrap.innerHTML = "";
  workflow.lines.forEach((line, index) => {
    const status = lastStatus[String(index + 1)] || {};
    const item = document.createElement("article");
    item.className = `lineItem ${status.status ? `is-${status.status}` : ""}`;
    item.innerHTML = `
      <div class="lineTop">
        <span class="lineBadge">${escapeHtml(t(status.status || "draft"))}</span>
        <div class="lineActions">
          ${line.segment_path ? `<audio controls preload="none" src="${mediaUrl(line.segment_path)}"></audio>` : ""}
          <button class="lineRunBtn" type="button">${line.segment_path ? "重新生成" : "生成"}</button>
        </div>
      </div>
      ${renderCandidates(line, index)}
      <div class="lineMeta">
        <label>编号<input data-field="id" value="${escapeAttr(line.id || String(index + 1).padStart(3, "0"))}" autocomplete="off"></label>
        <label>角色<input data-field="speaker" value="${escapeAttr(line.speaker || "")}" autocomplete="off" list="roleNames"></label>
        <label>音色<select data-field="voice">${voiceOptions(line.voice || "")}</select></label>
        <button class="deleteBtn" type="button">删除</button>
      </div>
      <div class="lineMeta lineMetaP1">
        <label>停顿毫秒<input data-field="pause_ms" type="number" min="0" step="50" value="${escapeAttr(line.pause_ms ?? "")}"></label>
        <label>音量<input data-field="volume" type="number" min="0" max="2" step="0.05" value="${escapeAttr(line.volume ?? 1)}"></label>
        <label>声像<input data-field="pan" type="number" min="-100" max="100" step="5" value="${escapeAttr(line.pan ?? 0)}"></label>
      </div>
      <div class="lineMeta lineMetaP2">
        <label>淡入<input data-field="fade_in_ms" type="number" min="0" step="50" value="${escapeAttr(line.fade_in_ms ?? 0)}"></label>
        <label>淡出<input data-field="fade_out_ms" type="number" min="0" step="50" value="${escapeAttr(line.fade_out_ms ?? 0)}"></label>
        <label>片段路径<input data-field="segment_path" value="${escapeAttr(line.segment_path || "")}" autocomplete="off"></label>
        <label class="checkLabel"><input data-field="locked" type="checkbox" ${line.locked ? "checked" : ""}> 锁定片段</label>
      </div>
      <label>文本<textarea data-field="text" spellcheck="false">${escapeHtml(line.text || "")}</textarea></label>
      <label class="lineContext">提示覆盖<textarea data-field="context" spellcheck="false">${escapeHtml(line.context || "")}</textarea></label>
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
      if (!inspectorSnapshot) inspectorSnapshot = cloneWorkflow();
      if (field.type === "checkbox") {
        target[field.dataset.field] = field.checked;
      } else if (field.type === "number" && field.value !== "") {
        target[field.dataset.field] = Number(field.value);
      } else {
        target[field.dataset.field] = field.value;
      }
      const ownerType = container.classList.contains("roleItem") ? "roles" : "script";
      const owner = workflow.nodes.find((node) => node.type === ownerType);
      if (owner) {
        owner.dirty = true;
        markDownstreamDirty(owner.id);
      }
      syncWorkflow();
    };
    field.addEventListener("input", update);
    field.addEventListener("change", update);
    field.addEventListener("blur", () => {
      if (inspectorSnapshot) {
        undoStack.push(inspectorSnapshot);
        undoStack = undoStack.slice(-30);
        redoStack = [];
        inspectorSnapshot = null;
      }
    });
  });
}

function hydrateWorkbench() {
  optionList($("workbenchVoice"), voices);
  const firstLine = workflow.lines?.[0] || {};
  setFieldValue("voiceText", firstLine.text || "");
  setFieldValue("workbenchVoice", firstLine.voice || workflow.defaults?.voice || "冰糖");
  setFieldValue("workbenchSpeed", workflow.defaults?.speed || "自然");
  setFieldValue("workbenchEmotion", workflow.defaults?.emotion || "自然");
  updateWorkbenchAudio(firstLine.segment_path || "");
}

function syncWorkbenchToWorkflow() {
  if (!$("voiceText")) return;
  workflow.defaults ||= {};
  workflow.roles ||= [];
  workflow.lines ||= [];
  const text = fieldValue("voiceText", "").trim();
  const voice = fieldValue("workbenchVoice", workflow.defaults.voice || "冰糖") || "冰糖";
  const speed = fieldValue("workbenchSpeed", "自然") || "自然";
  const emotion = fieldValue("workbenchEmotion", "自然") || "自然";
  workflow.defaults.engine = "preset";
  workflow.defaults.voice = voice;
  workflow.defaults.speed = speed;
  workflow.defaults.emotion = emotion;
  workflow.defaults.context = `语速：${speed}。情绪：${emotion}。`;
  if (!workflow.roles.length) {
    workflow.roles.push({ name: "配音员", engine: "preset", voice, context: workflow.defaults.context });
  } else {
    workflow.roles[0].name ||= "配音员";
    workflow.roles[0].engine = "preset";
    workflow.roles[0].voice = voice;
    workflow.roles[0].context = workflow.defaults.context;
  }
  workflow.roles = [workflow.roles[0]];
  if (!workflow.lines.length) {
    workflow.lines.push({
      id: "001",
      speaker: workflow.roles[0].name,
      voice,
      context: workflow.defaults.context,
      text,
      pause_ms: 0,
      volume: 1,
      fade_in_ms: 0,
      fade_out_ms: 0,
      pan: 0,
      duration_s: 0,
      locked: false,
      segment_path: "",
      candidate_paths: []
    });
  } else {
    workflow.lines[0].id ||= "001";
    workflow.lines[0].speaker = workflow.roles[0].name;
    workflow.lines[0].voice = voice;
    workflow.lines[0].context = workflow.defaults.context;
    workflow.lines[0].text = text;
  }
  workflow.lines = [workflow.lines[0]];
  const textNode = workflow.nodes?.find((node) => node.type === "script");
  const voiceNode = workflow.nodes?.find((node) => node.type === "roles");
  const dubbingNode = workflow.nodes?.find((node) => node.type === "tts");
  [textNode, voiceNode, dubbingNode].forEach((node) => {
    if (node) {
      node.dirty = true;
      if (node.status === "completed") node.status = "idle";
    }
  });
}

function updateWorkbenchAudio(path) {
  const audio = $("workbenchAudio");
  const link = $("downloadVoiceLink");
  if (!audio || !link) return;
  if (path) {
    const url = mediaUrl(path);
    audio.src = url;
    link.href = url;
    link.hidden = false;
  } else {
    audio.removeAttribute("src");
    link.hidden = true;
  }
}

async function generateWorkbenchAudio() {
  syncWorkbenchToWorkflow();
  if (!workflow.lines[0]?.text?.trim()) {
    showError(new Error("请输入要配音的文本。"));
    return;
  }
  await runLine(1);
}

function syncWorkflow(options = {}) {
  syncWorkbenchToWorkflow();
  workflow.name = fieldValue("projectName", workflow.name || "mimo-dialogue-demo") || "mimo-dialogue-demo";
  workflow.output_dir = fieldValue("outputDir", workflow.output_dir || "outputs/demo") || "outputs/demo";
  workflow.defaults.context = fieldValue("contextInput", workflow.defaults.context || "");
  workflow.defaults.engine = fieldValue("engineSelect", workflow.defaults.engine || "preset");
  workflow.defaults.voice = fieldValue("voiceSelect", workflow.defaults.voice || "冰糖");
  workflow.defaults.pause_ms = fieldNumber("pauseMs", workflow.defaults.pause_ms ?? 0);
  syncWorkbenchToWorkflow();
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
  workflow.merge.export_mp3 = workflow.merge.export_mp3 ?? true;
  workflow.merge.export_subtitles = workflow.merge.export_subtitles ?? true;
  (workflow.nodes || []).forEach((node) => {
    if (node.type === "tts") {
      node.params = {
        ...normalizeNodeParams(node),
        engine: workflow.defaults.engine,
        voice: workflow.defaults.voice,
        context: workflow.defaults.context
      };
    } else if (node.type === "merge") {
      node.params = {
        ...normalizeNodeParams(node),
        pause_ms: workflow.defaults.pause_ms,
        sample_rate: workflow.merge.sample_rate,
        channels: workflow.merge.channels
      };
    } else if (node.type === "export") {
      node.params = {
        ...normalizeNodeParams(node),
        output: workflow.merge.output,
        export_mp3: workflow.merge.export_mp3,
        export_package: workflow.merge.export_package
      };
    } else if (node.type === "subtitle") {
      node.params = { ...normalizeNodeParams(node), enabled: workflow.merge.export_subtitles };
    } else if (node.type !== "custom") {
      node.params = normalizeNodeParams(node);
    }
  });
  $("lineCount").textContent = `${workflow.lines.length} 行`;
  renderEstimate();
  renderTimeline();
  if (!options.skipRender) renderNodeInspector();
}

function collectWorkflow() {
  syncWorkflow();
  workflow.schema_version = workflow.schema_version || 1;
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
  if (!res.ok) throw new Error("保存失败");
  $("statusText").textContent = "已保存";
}

async function saveProject() {
  await saveWorkflow();
  const res = await fetch("/api/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectWorkflow())
  });
  if (!res.ok) throw new Error("项目保存失败");
  await loadProjects();
  $("statusText").textContent = "项目已保存";
}

function blockInvalidGraph() {
  const issues = validateGraph();
  if (!issues.length) return false;
  $("statusText").textContent = "图结构无效";
  $("logs").textContent = issues.join("\n");
  renderNodeInspector();
  return true;
}

function setNodeStatus(nodeId, status, dirty = false) {
  const node = workflow.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  node.status = status;
  node.dirty = dirty;
  renderCanvas();
}

async function runWorkflow(scopeIds = null) {
  if ($("workbenchPanel") && !scopeIds) {
    await generateWorkbenchAudio();
    return;
  }
  if (blockInvalidGraph()) return;
  workflow.nodes.forEach((node) => {
    if (!executableNodeTypes.has(node.type)) return;
    if (!scopeIds || scopeIds.includes(node.id)) node.status = "running";
    else node.status = "skipped";
  });
  renderCanvas();
  await saveWorkflow();
  const res = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectWorkflow())
  });
  if (!res.ok) throw await apiError(res);
  startPolling();
}

async function runNode(nodeId) {
  if (blockInvalidGraph()) return;
  const node = workflow.nodes.find((item) => item.id === nodeId);
  if (!node) return;
  workflow.nodes.forEach((item) => {
    if (item.id !== node.id && executableNodeTypes.has(item.type)) item.status = "skipped";
  });
  setNodeStatus(node.id, "running", false);
  try {
    if (node.type === "script" || node.type === "roles") {
      await saveWorkflow();
      setNodeStatus(node.id, "completed", false);
      markDownstreamDirty(node.id);
      renderCanvas();
      return;
    }
    if (node.type === "tts") {
      const index = Math.max(1, Math.min(Number(node.params?.line_index || 1), workflow.lines.length || 1));
      await runLine(index);
      setNodeStatus(node.id, "completed", false);
      markDownstreamDirty(node.id);
      return;
    }
    if (node.type === "merge" || node.type === "subtitle" || node.type === "export") {
      if (!workflow.lines?.[0]?.segment_path) {
        await generateWorkbenchAudio();
        return;
      }
      updateWorkbenchAudio(workflow.lines?.[0]?.segment_path || "");
      setNodeStatus(node.id, "completed", false);
      markDownstreamDirty(node.id);
      return;
    }
    if (node.type === "result") {
      if (!workflow.lines?.[0]?.segment_path) {
        await generateWorkbenchAudio();
        return;
      }
      updateWorkbenchAudio(workflow.lines?.[0]?.segment_path || "");
      setNodeStatus(node.id, "completed", false);
    }
  } catch (err) {
    setNodeStatus(node.id, "failed", true);
    throw err;
  }
}

async function runDownstream(nodeId) {
  if (blockInvalidGraph()) return;
  const ids = [nodeId, ...downstreamNodeIds(nodeId)];
  workflow.nodes.forEach((node) => {
    if (ids.includes(node.id)) node.status = "running";
    else if (executableNodeTypes.has(node.type)) node.status = "skipped";
  });
  renderCanvas();
  if (ids.some((id) => ["merge", "subtitle", "export", "result"].includes(workflow.nodes.find((node) => node.id === id)?.type))) {
    await runWorkflow(ids);
    return;
  }
  await runNode(nodeId);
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
  if (blockInvalidGraph()) return;
  const missing = (workflow.lines || []).filter((line) => !line.segment_path);
  if (missing.length) {
    $("statusText").textContent = "预览已阻止";
    $("logs").textContent = `预览合成需要先生成片段路径。缺少片段：${missing.map((line) => line.id || line.speaker || "台词").join("、")}`;
    return;
  }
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
    ["接口密钥", data.api_key],
    ["音频工具", Boolean(data.ffmpeg)],
    ["MiMo 技能", Boolean(data.skill_dir)]
  ];
  $("healthList").innerHTML = rows
    .map(([label, ok]) => `<div class="${ok ? "ok" : "bad"}"><span>${label}</span><b>${ok ? "正常" : "缺失"}</b></div>`)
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
        <span>${escapeHtml(t(item.type || "运行"))} · ${escapeHtml(t(item.status || ""))}</span>
        <strong>${escapeHtml(item.project || "项目")}</strong>
      </div>
    `).join("") || `<p class="emptyText">暂无运行记录。</p>`;
}

async function pollStatus() {
  const res = await fetch("/api/status");
  const data = await res.json();
  lastStatus = data.line_status || {};
  $("statusText").textContent = t(data.status || "idle");
  $("logs").textContent = (data.logs || []).join("\n");
  $("logs").scrollTop = $("logs").scrollHeight;
  if (workflow?.nodes?.length) {
    if (data.running) {
      workflow.nodes.forEach((node) => {
        if (node.status === "idle" && executableNodeTypes.has(node.type)) node.status = "running";
      });
    } else if (data.status === "completed" || data.status === "preview completed") {
      workflow.nodes.forEach((node) => {
        if (node.status === "running" || node.dirty) {
          node.status = "completed";
          node.dirty = false;
        }
      });
    } else if (data.status === "failed") {
      workflow.nodes.forEach((node) => {
        if (node.status === "running") node.status = "failed";
      });
    }
  }
  if (data.result?.exports) {
    setResultHtml(renderExports(data.result.exports));
    if (data.result.exports.mp3 || data.result.exports.wav) {
      const previewAudio = $("previewAudio");
      if (previewAudio) previewAudio.src = mediaUrl(data.result.exports.mp3 || data.result.exports.wav);
    }
    applyTimelineResult(data.result.exports.timeline || []);
  } else if (data.result?.merged) {
    setResultText(data.result.merged);
    const previewAudio = $("previewAudio");
    if (previewAudio) previewAudio.src = mediaUrl(data.result.merged);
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
      if (idx === 1) updateWorkbenchAudio(data.result.segment);
      await saveWorkflow();
    }
  } else if (data.error) {
    setResultText(data.error);
  }
  renderCanvas();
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
    <div><span>字符</span><b>${chars}</b></div>
    <div><span>调用</span><b>${calls}</b></div>
    <div><span>已生成</span><b>${generated}/${lines.length}</b></div>
    <div><span>已锁定</span><b>${locked}</b></div>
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
            <strong>${escapeHtml(entry.line.speaker || `第 ${entry.index + 1} 行`)}</strong>
            <span>${entry.duration.toFixed(1)}s · ${entry.line.pause_ms || workflow.defaults.pause_ms || 0}ms</span>
          </div>
          ${
            pauseWidth > 0
              ? `<div class="timelinePause" style="left:${left + width}%;width:${pauseWidth}%"></div>`
              : ""
          }
        `;
      })
      .join("") || `<p class="emptyText">生成片段后显示时间线。</p>`;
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
              <button type="button" data-candidate-line="${index}" data-candidate-path="${escapeAttr(path)}">使用 ${candidateIndex + 1}</button>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderExports(exports) {
  const links = [];
  if (exports.wav) links.push(`<a href="${mediaUrl(exports.wav)}" target="_blank" rel="noreferrer">波形音频</a>`);
  if (exports.mp3) links.push(`<a href="${mediaUrl(exports.mp3)}" target="_blank" rel="noreferrer">压缩音频</a>`);
  if (exports.subtitles?.srt) links.push(`<a href="${mediaUrl(exports.subtitles.srt)}" target="_blank" rel="noreferrer">字幕一</a>`);
  if (exports.subtitles?.vtt) links.push(`<a href="${mediaUrl(exports.subtitles.vtt)}" target="_blank" rel="noreferrer">字幕二</a>`);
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
  return new Error(err.error || `请求失败：${res.status}`);
}

function showError(err) {
  $("statusText").textContent = "错误";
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
      const label = voice || "默认";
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

function on(id, eventName, handler) {
  const element = $(id);
  if (element) element.addEventListener(eventName, handler);
}

bindGlobalFields();

on("saveBtn", "click", () => saveWorkflow().catch(showError));
on("saveProjectBtn", "click", () => saveProject().catch(showError));
on("runBtn", "click", () => runWorkflow().catch(showError));
on("retryFailedBtn", "click", () => retryFailed().catch(showError));
on("cancelBtn", "click", () => cancelWorkflow().catch(showError));
on("refreshBtn", "click", pollStatus);
on("healthBtn", "click", () => loadHealth().catch(showError));
on("historyBtn", "click", () => loadHistory().catch(showError));
on("addLineBtn", "click", addLine);
on("addRoleBtn", "click", addRole);
on("generateVoiceBtn", "click", () => generateWorkbenchAudio().catch(showError));
["voiceText", "workbenchVoice", "workbenchSpeed", "workbenchEmotion"].forEach((id) => {
  on(id, "input", () => {
    syncWorkbenchToWorkflow();
    syncWorkflow({ skipRender: true });
    renderCanvas();
  });
  on(id, "change", () => {
    syncWorkbenchToWorkflow();
    syncWorkflow({ skipRender: true });
    renderCanvas();
  });
});
on("toggleRailBtn", "click", () => {
  document.body.classList.add("isRailHidden");
});
on("showRailBtn", "click", () => {
  document.body.classList.remove("isRailHidden");
});
on("toggleEditorBtn", "click", () => {
  document.body.classList.add("isEditorHidden");
});
on("showEditorBtn", "click", () => {
  document.body.classList.remove("isEditorHidden");
});
on("importScriptBtn", "click", () => {
  $("importBox").hidden = !$("importBox").hidden;
});
on("closeImportBtn", "click", () => {
  $("importBox").hidden = true;
});
on("parseScriptBtn", "click", importScript);

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (suppressNextNodeClick) {
    suppressNextNodeClick = false;
    return;
  }
  if (target.dataset.graphUndo != null) {
    undoCanvas();
    return;
  }
  if (target.dataset.graphRedo != null) {
    redoCanvas();
    return;
  }
  if (target.dataset.graphValidate != null) {
    const issues = validateGraph();
    $("statusText").textContent = issues.length ? "图结构无效" : "图结构有效";
    $("logs").textContent = issues.length ? issues.join("\n") : "图结构有效。";
    renderNodeInspector();
    return;
  }
  if (target.dataset.nodeClose != null) {
    setSelectedNodes([], null);
    renderCanvas();
    return;
  }
  const runNodeId = target.dataset.nodeRun;
  if (runNodeId) {
    runNode(runNodeId).catch(showError);
    return;
  }
  const runDownstreamId = target.dataset.nodeRunDownstream;
  if (runDownstreamId) {
    runDownstream(runDownstreamId).catch(showError);
    return;
  }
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
    selectNode(node.dataset.nodeId, event.shiftKey || event.ctrlKey || event.metaKey);
    return;
  }
  if (target.closest(".infiniteCanvas") && selectedNodeId) {
    setSelectedNodes([], null);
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

document.querySelector(".canvasViewport")?.addEventListener("wheel", (event) => {
  const hasSelection = selectedNodeIds.size || selectedNodeId;
  if (!hasSelection) return;
  event.preventDefault();
  const factor = event.deltaY < 0 ? 1.06 : 0.94;
  scaleSelectedNodes(factor);
}, { passive: false });

document.addEventListener("pointerdown", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement) || isNodeControl(target)) return;
  const viewport = target.closest(".canvasViewport");
  const isCanvas = target.closest(".infiniteCanvas") || viewport;
  const nodeElement = target.closest(".workflowNode");
  if (!(nodeElement instanceof HTMLElement)) {
    if (!isCanvas) return;
    if (canvasMode === "pan" || event.button === 1 || event.shiftKey) {
      canvasDragState = {
        startX: event.clientX,
        startY: event.clientY,
        originX: canvasPan.x,
        originY: canvasPan.y,
        moved: false
      };
      target.setPointerCapture?.(event.pointerId);
      return;
    }
    if (canvasMode === "select" && event.button === 0) {
      const origin = worldPoint(event);
      selectionState = { origin, moved: false };
      setSelectedNodes([], null);
      updateSelectionBox(origin);
      target.setPointerCapture?.(event.pointerId);
      renderCanvas();
      return;
    }
    return;
  }
  const nodeId = nodeElement.dataset.nodeId;
  const node = workflow?.nodes?.find((item) => item.id === nodeId);
  if (!node) return;
  pushUndo();
  if (!selectedNodeIds.has(nodeId)) setSelectedNodes([nodeId], nodeId);
  else selectedNodeId = nodeId;
  const origins = workflow.nodes
    .filter((item) => selectedNodeIds.has(item.id))
    .map((item) => ({ id: item.id, x: item.x, y: item.y, scale: item.scale || 1 }));
  dragState = {
    nodeId,
    startX: event.clientX,
    startY: event.clientY,
    originX: node.x,
    originY: node.y,
    origins,
    moved: false
  };
  nodeElement.setPointerCapture?.(event.pointerId);
});

document.addEventListener("pointermove", (event) => {
  if (canvasDragState) {
    const dx = event.clientX - canvasDragState.startX;
    const dy = event.clientY - canvasDragState.startY;
    if (!canvasDragState.moved && Math.hypot(dx, dy) < 4) return;
    canvasDragState.moved = true;
    canvasPan = {
      x: canvasDragState.originX + dx,
      y: canvasDragState.originY + dy
    };
    applyCanvasPan();
    return;
  }
  if (selectionState) {
    const current = worldPoint(event);
    if (!selectionState.moved && Math.hypot(current.x - selectionState.origin.x, current.y - selectionState.origin.y) < 4) return;
    selectionState.moved = true;
    updateSelectionBox(current);
    return;
  }
  if (!dragState) return;
  const dx = event.clientX - dragState.startX;
  const dy = event.clientY - dragState.startY;
  if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
  dragState.moved = true;
  moveSelectedNodes(dragState.origins, dx, dy);
});

document.addEventListener("pointerup", () => {
  if (canvasDragState) {
    suppressNextNodeClick = canvasDragState.moved;
    canvasDragState = null;
    return;
  }
  if (selectionState) {
    const box = $("selectionBox");
    if (box) box.hidden = true;
    suppressNextNodeClick = selectionState.moved;
    selectionState = null;
    renderCanvas();
    return;
  }
  if (!dragState) return;
  suppressNextNodeClick = dragState.moved;
  if (dragState.moved) {
    selectedNodeId = dragState.nodeId;
    syncWorkflow();
  }
  dragState = null;
});

document.addEventListener("keydown", (event) => {
  if (isTypingTarget(event.target)) return;
  const key = event.key.toLowerCase();
  const mod = event.ctrlKey || event.metaKey;
  if (event.code === "Space") {
    event.preventDefault();
    setCanvasMode("pan");
    return;
  }
  if (key === "delete" || key === "backspace") {
    event.preventDefault();
    deleteSelectedNodes();
    return;
  }
  if (mod && key === "a") {
    event.preventDefault();
    setSelectedNodes((workflow.nodes || []).map((node) => node.id), workflow.nodes?.[0]?.id || null);
    renderCanvas();
    return;
  }
  if (mod && key === "c") {
    event.preventDefault();
    copySelectedNodes();
    return;
  }
  if (mod && key === "v") {
    event.preventDefault();
    pasteNodes();
    return;
  }
  if (mod && key === "z" && !event.shiftKey) {
    event.preventDefault();
    undoCanvas();
    return;
  }
  if ((mod && key === "y") || (mod && event.shiftKey && key === "z")) {
    event.preventDefault();
    redoCanvas();
    return;
  }
  if (mod && (key === "=" || key === "+")) {
    event.preventDefault();
    scaleSelectedNodes(1.08);
    return;
  }
  if (mod && key === "-") {
    event.preventDefault();
    scaleSelectedNodes(0.92);
    return;
  }
  if (mod && key === "0") {
    event.preventDefault();
    scaleSelectedNodes(1, 1);
    return;
  }
  const step = event.shiftKey ? 20 : 6;
  if (key === "arrowleft") {
    event.preventDefault();
    moveSelectedBy(-step, 0);
  } else if (key === "arrowright") {
    event.preventDefault();
    moveSelectedBy(step, 0);
  } else if (key === "arrowup") {
    event.preventDefault();
    moveSelectedBy(0, -step);
  } else if (key === "arrowdown") {
    event.preventDefault();
    moveSelectedBy(0, step);
  }
});

document.addEventListener("keyup", (event) => {
  if (event.code === "Space" && canvasMode === "pan") setCanvasMode("select");
});

Promise.all([loadWorkflow(), loadHealth(), loadProjects(), loadHistory()])
  .then(pollStatus)
  .catch(showError);
