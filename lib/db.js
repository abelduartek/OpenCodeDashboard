// ---- IndexedDB minimal key/value store (persists the chosen file handle) ----
const IDB_NAME = "dashboard-uso-ia";
const IDB_STORE = "kv";
const HANDLE_KEY = "dbFileHandle";

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbDel(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

window.resetDashboardDb = async function () {
  try { await idbDel(HANDLE_KEY); } catch (e) {}
  location.reload();
};

// ---- sql.js (SQLite compiled to WASM) loader ----
// The .wasm is embedded as a base64 data: URI (lib/sql-wasm-data.js) instead of
// being fetched as a separate file: browsers block fetch()/XHR to file:// URLs
// from script (only <script src> tags may load local files), which would break
// this when the dashboard is opened directly (no server) via file://.
let sqlJsPromise = null;
function loadSqlJs() {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: (file) => {
        if (file.endsWith(".wasm") && window.SQL_WASM_BASE64) {
          return "data:application/wasm;base64," + window.SQL_WASM_BASE64;
        }
        return "lib/" + file;
      }
    });
  }
  return sqlJsPromise;
}

// ---- port of build_data.py: SQLite rows -> APP_DATA shape ----
const TASK_ID_RE = /<task id="(ses_[A-Za-z0-9]+)"/;
const HEADING_RE = /^\s*#\s/;

function trunc(s, n) {
  if (s === undefined || s === null) return s;
  s = String(s);
  return s.length > n ? s.slice(0, n) + "… [truncado]" : s;
}
function isTruthy(v) {
  if (v === null || v === undefined || v === "" || v === 0 || v === false) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v).length > 0;
  return true;
}
function projectLabel(pid, worktree) {
  if (pid === "global") return "Pessoal / diversos";
  if (worktree) {
    const parts = String(worktree).split(/[\\/]/);
    return parts[parts.length - 1];
  }
  return pid;
}
function queryAll(db, sql) {
  const stmt = db.prepare(sql);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function buildAppData(db) {
  const projects = {};
  queryAll(db, "SELECT id, worktree FROM project").forEach((r) => {
    projects[r.id] = projectLabel(r.id, r.worktree);
  });

  const sessionRows = queryAll(
    db,
    `SELECT id, project_id, parent_id, slug, title, time_created, time_updated,
            model, cost, tokens_input, tokens_output, tokens_cache_read
     FROM session ORDER BY time_created DESC`
  );

  const parentOf = {};
  sessionRows.forEach((r) => { parentOf[r.id] = r.parent_id; });

  const partsByMsg = {};
  queryAll(db, "SELECT id, message_id, session_id, data FROM part ORDER BY time_created").forEach((r) => {
    (partsByMsg[r.message_id] || (partsByMsg[r.message_id] = [])).push(JSON.parse(r.data));
  });

  const messagesBySession = {};
  queryAll(db, "SELECT id, session_id, data FROM message ORDER BY time_created").forEach((r) => {
    const d = JSON.parse(r.data);
    const sid = r.session_id;
    const isChild = !!parentOf[sid];
    const entry = {
      id: r.id, role: d.role, agent: d.agent,
      model: (d.model && d.model.modelID) || d.modelID,
      time: d.time && d.time.created,
      error: null, parts: [], tokens: null, origin: null
    };
    if (d.error) {
      entry.error = { name: d.error.name, message: trunc(d.error.data && d.error.data.message, 300) };
    }

    let tokIn = 0, tokOut = 0, tokReason = 0, tokCache = 0;
    (partsByMsg[r.id] || []).forEach((p) => {
      const t = p.type;
      if (t === "text") {
        const txt = p.text || "";
        if (txt.trim()) entry.parts.push({ type: "text", text: trunc(txt, 8000) });
      } else if (t === "tool") {
        const state = p.state || {};
        const inp = state.input;
        const out = state.output;
        let childId = null, skillName = null;
        if (p.tool === "task" && out) {
          const m = TASK_ID_RE.exec(out);
          if (m) childId = m[1];
        }
        if (p.tool === "skill" && inp && typeof inp === "object") skillName = inp.name;
        entry.parts.push({
          type: "tool", tool: p.tool, status: state.status,
          input: trunc(isTruthy(inp) ? JSON.stringify(inp) : null, 300),
          output: trunc(out, 600),
          childSessionId: childId, skillName: skillName
        });
      } else if (t === "patch") {
        entry.parts.push({ type: "patch", summary: trunc(JSON.stringify(p), 300) });
      } else if (t === "step-finish") {
        const tk = p.tokens || {};
        tokIn += tk.input || 0;
        tokOut += tk.output || 0;
        tokReason += tk.reasoning || 0;
        tokCache += (tk.cache && tk.cache.read) || 0;
      }
    });
    if (tokIn || tokOut || tokReason || tokCache) {
      entry.tokens = { input: tokIn, output: tokOut, reasoning: tokReason, cacheRead: tokCache };
    }
    if (entry.role === "user") {
      if (isChild) {
        entry.origin = "delegated";
      } else {
        const firstText = entry.parts.find((p) => p.type === "text");
        entry.origin = (firstText && HEADING_RE.test(firstText.text)) ? "skill" : "human";
      }
    }
    (messagesBySession[sid] || (messagesBySession[sid] = [])).push(entry);
  });

  function computeOwnStats(msgs) {
    const tokensByAgent = {}, toolUsage = {}, skillUsage = {};
    let subagentCallCount = 0, errorCount = 0;
    const times = [];
    msgs.forEach((m) => {
      if (m.time) times.push(m.time);
      if (m.role === "assistant") {
        const agent = m.agent || "(sem agente)";
        const tb = tokensByAgent[agent] || (tokensByAgent[agent] = { input: 0, output: 0, cacheRead: 0, messages: 0 });
        tb.messages++;
        if (m.tokens) { tb.input += m.tokens.input; tb.output += m.tokens.output; tb.cacheRead += m.tokens.cacheRead; }
        if (m.error) errorCount++;
      }
      m.parts.forEach((p) => {
        if (p.type !== "tool") return;
        toolUsage[p.tool] = (toolUsage[p.tool] || 0) + 1;
        if (p.tool === "skill" && p.skillName) skillUsage[p.skillName] = (skillUsage[p.skillName] || 0) + 1;
        if (p.tool === "task") subagentCallCount++;
      });
    });
    const durationMs = times.length >= 2 ? Math.max(...times) - Math.min(...times) : 0;
    return { tokensByAgent, toolUsage, skillUsage, subagentCallCount, errorCount, messageCount: msgs.length, durationMs };
  }

  function mergeStats(a, b) {
    const out = {
      tokensByAgent: {}, toolUsage: Object.assign({}, a.toolUsage), skillUsage: Object.assign({}, a.skillUsage),
      subagentCallCount: a.subagentCallCount + b.subagentCallCount,
      errorCount: a.errorCount + b.errorCount,
      messageCount: a.messageCount + b.messageCount,
      durationMs: Math.max(a.durationMs, b.durationMs)
    };
    Object.keys(a.tokensByAgent).forEach((k) => out.tokensByAgent[k] = Object.assign({}, a.tokensByAgent[k]));
    Object.keys(b.tokensByAgent).forEach((agent) => {
      const dest = out.tokensByAgent[agent] || (out.tokensByAgent[agent] = { input: 0, output: 0, cacheRead: 0, messages: 0 });
      dest.input += b.tokensByAgent[agent].input;
      dest.output += b.tokensByAgent[agent].output;
      dest.cacheRead += b.tokensByAgent[agent].cacheRead;
      dest.messages += b.tokensByAgent[agent].messages;
    });
    Object.keys(b.toolUsage).forEach((tool) => out.toolUsage[tool] = (out.toolUsage[tool] || 0) + b.toolUsage[tool]);
    Object.keys(b.skillUsage).forEach((name) => out.skillUsage[name] = (out.skillUsage[name] || 0) + b.skillUsage[name]);
    return out;
  }

  const ownStatsBySession = {};
  Object.keys(messagesBySession).forEach((sid) => ownStatsBySession[sid] = computeOwnStats(messagesBySession[sid]));

  const childrenByParent = {};
  Object.keys(parentOf).forEach((sid) => {
    const pid = parentOf[sid];
    if (pid) (childrenByParent[pid] || (childrenByParent[pid] = [])).push(sid);
  });

  const sessions = sessionRows.map((row) => {
    const sid = row.id;
    const msgs = messagesBySession[sid] || [];
    const assistantMsgs = msgs.filter((m) => m.role === "assistant");
    const errorCount = assistantMsgs.filter((m) => m.error).length;
    let firstUser = msgs.find((m) => m.role === "user" && m.origin === "human" && m.parts.some((p) => p.type === "text"));
    if (!firstUser) firstUser = msgs.find((m) => m.role === "user" && m.parts.some((p) => p.type === "text"));
    let preview = "";
    if (firstUser) {
      const tp = firstUser.parts.find((p) => p.type === "text");
      if (tp) preview = trunc(tp.text, 140);
    }
    const agentsUsed = Array.from(new Set(msgs.filter((m) => m.agent).map((m) => m.agent))).sort();
    const modelsUsed = Array.from(new Set(msgs.filter((m) => m.model).map((m) => m.model))).sort();
    const own = ownStatsBySession[sid] || computeOwnStats([]);
    let rollup = own;
    (childrenByParent[sid] || []).forEach((cid) => {
      rollup = mergeStats(rollup, ownStatsBySession[cid] || computeOwnStats([]));
    });
    return {
      id: sid, parentId: row.parent_id, title: row.title || row.slug,
      project: projects[row.project_id] || row.project_id,
      timeCreated: row.time_created, timeUpdated: row.time_updated,
      messageCount: msgs.length, agents: agentsUsed, models: modelsUsed,
      tokensInput: row.tokens_input, tokensOutput: row.tokens_output, tokensCacheRead: row.tokens_cache_read,
      errorCount, preview, ownStats: own, rollupStats: rollup,
      childIds: childrenByParent[sid] || []
    };
  });

  const chats = {};
  Object.keys(messagesBySession).forEach((sid) => chats[sid] = messagesBySession[sid]);

  return { sessions, chats };
}

async function parseDbFile(arrayBuffer) {
  const SQL = await loadSqlJs();
  const db = new SQL.Database(new Uint8Array(arrayBuffer));
  try {
    return buildAppData(db);
  } finally {
    db.close();
  }
}

// ---- File System Access API (persists the picked file across visits) ----
const supportsFSA = "showOpenFilePicker" in window;

async function getSavedHandle() {
  if (!supportsFSA) return null;
  try { return await idbGet(HANDLE_KEY); } catch (e) { return null; }
}
// Returns null when the user backs out on the large-file warning screen.
async function readHandleBytes(handle) {
  const file = await handle.getFile();
  if (!(await confirmIfLarge(file.size))) return null;
  return await file.arrayBuffer();
}

// ---- Large-file guard ----
// The whole DB is loaded into memory (ArrayBuffer + WASM heap + parsed rows),
// so big files can fail to load or freeze the tab. Warn before reading.
const SIZE_WARN_BYTES = 1.5 * 1024 * 1024 * 1024; // ~1.5 GB

function formatBytes(n) {
  const GB = 1024 * 1024 * 1024;
  return n >= GB ? (n / GB).toFixed(2) + " GB" : Math.round(n / (1024 * 1024)) + " MB";
}

// Resolves true = proceed with loading, false = user backed out.
function confirmIfLarge(sizeBytes) {
  if (sizeBytes <= SIZE_WARN_BYTES) return Promise.resolve(true);
  return new Promise((resolve) => {
    const overlay = buildOverlay({
      title: "Banco muito grande",
      text: `Este <code>opencode.db</code> tem <strong>${formatBytes(sizeBytes)}</strong>. ` +
        "O dashboard carrega o arquivo inteiro na memória do navegador — acima de ~2 GB a leitura pode falhar ou travar a aba.<br><br>" +
        '<span style="font-size:12px">Recomendado: limpar sessões antigas do banco e tentar de novo.</span>',
      buttonLabel: "Tentar mesmo assim"
    });
    const alt = overlay.querySelector("#dbAltAction");
    alt.innerHTML = '<a href="#" style="color:var(--text-muted)">Voltar</a>';
    overlay.querySelector("#dbPrimaryBtn").addEventListener("click", () => {
      overlay.remove();
      resolve(true);
    });
    alt.querySelector("a").addEventListener("click", (e) => {
      e.preventDefault();
      overlay.remove();
      resolve(false);
    });
  });
}

// ---- Welcome / resume overlay ----
function buildOverlay(opts) {
  const overlay = document.createElement("div");
  overlay.id = "dbWelcomeOverlay";
  overlay.style.cssText = "position:fixed;inset:0;background:var(--page);z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px";
  overlay.innerHTML = `
    <div style="max-width:460px;text-align:center">
      <h1 style="font-size:20px;margin-bottom:8px">${opts.title}</h1>
      <p style="color:var(--text-secondary);font-size:14px;margin-bottom:20px">${opts.text}</p>
      <button id="dbPrimaryBtn" class="metric-btn active" style="padding:10px 20px;font-size:14px;border-radius:8px">${opts.buttonLabel}</button>
      <p id="dbStatusMsg" style="color:var(--text-muted);font-size:12px;margin-top:14px"></p>
      <p id="dbAltAction" style="font-size:12px;margin-top:10px"></p>
      <input type="file" id="dbFileInput" accept=".db" style="display:none">
    </div>`;
  document.body.appendChild(overlay);
  return overlay;
}

function showWelcome(onReady) {
  const overlay = buildOverlay({
    title: "Dashboard de Uso — Assistente IA",
    text: 'Selecione o arquivo <code>opencode.db</code> (base local do assistente) para gerar o dashboard. A leitura acontece só no seu navegador — nada é enviado para fora da sua máquina.<br><br>' +
      'Normalmente fica em:<br><code>%USERPROFILE%\\.local\\share\\opencode\\opencode.db</code><br>' +
      '<span style="font-size:12px">(no Explorer: <code>C:\\Users\\SEU_USUÁRIO\\.local\\share\\opencode\\opencode.db</code>)</span>',
    buttonLabel: "Selecionar opencode.db"
  });
  const btn = overlay.querySelector("#dbPrimaryBtn");
  const status = overlay.querySelector("#dbStatusMsg");
  const input = overlay.querySelector("#dbFileInput");

  if (!supportsFSA) {
    status.textContent = "Seu navegador não suporta acesso persistente a arquivos — vai pedir pra selecionar o arquivo toda vez que abrir o dashboard.";
  }

  async function handleBytes(bytes) {
    status.textContent = "Lendo base de dados…";
    try {
      const data = await parseDbFile(bytes);
      overlay.remove();
      onReady(data);
    } catch (e) {
      console.error(e);
      status.textContent = 'Não foi possível ler esse arquivo como opencode.db. Confirme o arquivo e tente de novo.';
    }
  }

  btn.addEventListener("click", async () => {
    if (supportsFSA) {
      let handle;
      try {
        [handle] = await window.showOpenFilePicker({
          types: [{ description: "opencode.db", accept: { "application/octet-stream": [".db"] } }]
        });
      } catch (e) {
        return; // usuário cancelou
      }
      const bytes = await readHandleBytes(handle);
      if (!bytes) return; // usuário desistiu na tela de "banco muito grande"
      await idbSet(HANDLE_KEY, handle);
      handleBytes(bytes);
    } else {
      input.click();
    }
  });

  input.addEventListener("change", async () => {
    const file = input.files[0];
    if (!file) return;
    if (!(await confirmIfLarge(file.size))) return;
    handleBytes(await file.arrayBuffer());
  });
}

function showResume(handle, onReady) {
  const overlay = buildOverlay({
    title: "Continuar com o banco salvo?",
    text: `O navegador pede pra confirmar o acesso a <code>${handle.name}</code> de novo (medida de segurança do navegador) — não é preciso escolher o caminho outra vez.`,
    buttonLabel: "Continuar"
  });
  const btn = overlay.querySelector("#dbPrimaryBtn");
  const status = overlay.querySelector("#dbStatusMsg");
  const alt = overlay.querySelector("#dbAltAction");
  alt.innerHTML = '<a href="#" id="dbPickOther" style="color:var(--text-muted)">Selecionar outro arquivo</a>';

  btn.addEventListener("click", async () => {
    let granted = false;
    try { granted = (await handle.requestPermission({ mode: "read" })) === "granted"; } catch (e) {}
    if (!granted) { status.textContent = "Acesso negado. Selecione o arquivo novamente."; return; }
    const bytes = await readHandleBytes(handle);
    if (!bytes) return; // usuário desistiu na tela de "banco muito grande"
    status.textContent = "Lendo base de dados…";
    try {
      const data = await parseDbFile(bytes);
      overlay.remove();
      onReady(data);
    } catch (e) {
      console.error(e);
      status.textContent = 'Não foi possível ler esse arquivo como opencode.db.';
    }
  });

  overlay.querySelector("#dbPickOther").addEventListener("click", (e) => {
    e.preventDefault();
    overlay.remove();
    showWelcome(onReady);
  });
}

// ---- Public entry point ----
async function initDashboard(onReady) {
  const handle = await getSavedHandle();
  if (handle) {
    let state = "prompt";
    try { state = await handle.queryPermission({ mode: "read" }); } catch (e) {}
    if (state === "granted") {
      try {
        const bytes = await readHandleBytes(handle);
        if (!bytes) { showResume(handle, onReady); return; } // desistiu -> permite trocar de arquivo
        const data = await parseDbFile(bytes);
        onReady(data);
        return;
      } catch (e) {
        console.error("Falha ao reabrir banco salvo:", e);
      }
    } else {
      showResume(handle, onReady);
      return;
    }
  }
  showWelcome(onReady);
}

window.initDashboard = initDashboard;
