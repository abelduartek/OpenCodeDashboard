// ---- shared helpers ----
function fmt(n) {
  if (n === undefined || n === null) return "0";
  if (n >= 1e6) return (n/1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n/1e3).toFixed(1) + "K";
  return String(n);
}
function fmtDate(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", {hour:"2-digit", minute:"2-digit"});
}
function fmtDateShort(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("pt-BR");
}
function escapeHtml(s) {
  if (s === undefined || s === null) return "";
  return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function qs(name) {
  return new URLSearchParams(location.search).get(name);
}

function pageHref(path, extraParams) {
  const url = new URL(path, location.href);
  const current = new URLSearchParams(location.search);
  current.forEach((v, k) => { if (!url.searchParams.has(k)) url.searchParams.set(k, v); });
  if (extraParams) Object.keys(extraParams).forEach(k => url.searchParams.set(k, extraParams[k]));
  return url.pathname + url.search;
}

function renderNav(active) {
  const params = new URLSearchParams(location.search);
  const q = params.toString() ? "?" + params.toString() : "";
  const items = [
    { href: "index.html" + q, label: "Dashboard", key: "dashboard" },
    { href: "sessions.html" + q, label: "Sessões", key: "sessions" },
    { href: "analysis.html" + q, label: "Análise de Sessão", key: "analysis" }
  ];
  const inner = items.map(i =>
    `<a href="${i.href}" class="${i.key === active ? 'active' : ''}">${i.label}</a>`
  ).join("");
  // a página de análise não abre o banco — o link de troca não faz sentido lá
  const reset = active === "analysis" ? "" :
    `<a href="#" style="margin-left:auto;color:var(--text-muted)" onclick="if(window.resetDashboardDb)window.resetDashboardDb();return false;">Trocar banco</a>`;
  return `<nav class="topnav"><div class="inner">
    <span class="brand">Assistente IA — Uso</span>${inner}
    <a href="#" id="trocarBancoLink" style="margin-left:auto;color:var(--text-muted)" onclick="if(window.resetDashboardDb)window.resetDashboardDb();return false;">Trocar banco</a>
  </div></nav>`;
}

function ensureTooltip() {
  let t = document.getElementById("tooltip");
  if (!t) {
    t = document.createElement("div");
    t.id = "tooltip";
    t.className = "tooltip";
    document.body.appendChild(t);
  }
  return t;
}
function showTip(evt, text) {
  const t = ensureTooltip();
  t.textContent = text;
  t.style.opacity = 1;
  t.style.left = (evt.clientX + 12) + "px";
  t.style.top = (evt.clientY + 12) + "px";
}
function hideTip() { const t = document.getElementById("tooltip"); if (t) t.style.opacity = 0; }

// ---- derive dashboard aggregates from APP_DATA ----
function buildAggregates(data) {
  const sessions = data.sessions;
  const chats = data.chats;

  let userMsgs = 0, assistantMsgs = 0, errorCount = 0;
  let tokensInput = 0, tokensOutput = 0, tokensCacheRead = 0;
  const models = {}, agents = {}, errors = {};
  const modelsTokens = {}, agentsTokens = {};
  const daily = {}, dailyTokens = {};
  const durations = [];

  sessions.forEach(s => {
    const day = fmtDateShort(s.timeCreated).split("/").reverse().join("-");
    daily[day] = (daily[day] || 0) + 1;
    dailyTokens[day] = (dailyTokens[day] || 0) + (s.tokensInput || 0) + (s.tokensOutput || 0);
    tokensInput += s.tokensInput || 0;
    tokensOutput += s.tokensOutput || 0;
    tokensCacheRead += s.tokensCacheRead || 0;
  });

  Object.values(chats).forEach(msgs => {
    msgs.forEach(m => {
      if (m.role === "user") userMsgs++;
      if (m.role === "assistant") {
        assistantMsgs++;
        const mTokens = m.tokens ? (m.tokens.input || 0) + (m.tokens.output || 0) : 0;
        if (m.model) {
          models[m.model] = (models[m.model] || 0) + 1;
          modelsTokens[m.model] = (modelsTokens[m.model] || 0) + mTokens;
        }
        if (m.agent) {
          agents[m.agent] = (agents[m.agent] || 0) + 1;
          agentsTokens[m.agent] = (agentsTokens[m.agent] || 0) + mTokens;
        }
        if (m.error) {
          errorCount++;
          errors[m.error.name || "unknown"] = (errors[m.error.name || "unknown"] || 0) + 1;
        }
      }
    });
  });

  return {
    sessions: sessions.length,
    messages: userMsgs + assistantMsgs,
    userMsgs, assistantMsgs, errorCount,
    tokensInput, tokensOutput, tokensCacheRead,
    models, agents, errors, daily,
    modelsTokens, agentsTokens, dailyTokens
  };
}

// ---- chart renderers (self-contained SVG) ----
function renderDailyChart(container, daily, opts) {
  opts = opts || {};
  const unit = opts.unit || "sessões";
  const days = Object.keys(daily).sort();
  const values = days.map(d => daily[d]);
  const max = Math.max(...values, 1);
  const w = 620, h = 200, padL = 30, padB = 26, padT = 10;
  const plotW = w - padL - 10, plotH = h - padT - padB;
  const barSlot = plotW / days.length;
  const barW = Math.min(20, barSlot * 0.6);

  const gridSteps = 4;
  let gridlines = "";
  for (let i = 0; i <= gridSteps; i++) {
    const y = padT + plotH - (plotH * i / gridSteps);
    const val = Math.round(max * i / gridSteps);
    gridlines += `<line class="grid-line" x1="${padL}" x2="${w-10}" y1="${y}" y2="${y}" />`;
    gridlines += `<text class="axis-label" x="${padL-6}" y="${y+3}" text-anchor="end">${fmt(val)}</text>`;
  }

  let bars = "";
  days.forEach((day, i) => {
    const v = values[i];
    const barH = max > 0 ? (v / max) * plotH : 0;
    const x = padL + i * barSlot + (barSlot - barW) / 2;
    const y = padT + plotH - barH;
    const showLabel = (i % Math.ceil(days.length/6) === 0) || i === days.length - 1;
    const label = day.slice(5).replace("-", "/");
    bars += `<rect class="bar" x="${x}" y="${y}" width="${barW}" height="${Math.max(barH,1)}" rx="3"
              data-day="${day}" data-v="${v}" style="fill:var(--seq-500)"></rect>`;
    if (showLabel) {
      bars += `<text class="axis-label" x="${x + barW/2}" y="${h-6}" text-anchor="middle">${label}</text>`;
    }
  });

  container.innerHTML = `<svg width="100%" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMinYMin meet">
    <line class="grid-line" x1="${padL}" x2="${padL}" y1="${padT}" y2="${padT+plotH}" stroke="var(--baseline)" />
    ${gridlines}${bars}
  </svg>`;
  container.querySelectorAll("rect.bar").forEach(rect => {
    rect.addEventListener("mousemove", e => showTip(e, `${rect.dataset.day}: ${fmt(+rect.dataset.v)} ${unit}`));
    rect.addEventListener("mouseleave", hideTip);
  });
}

function truncateLabel(name, maxChars) {
  if (!name) return "";
  return name.length > maxChars ? name.slice(0, maxChars - 1) + "…" : name;
}

function renderCategoricalBar(container, entries, opts) {
  opts = opts || {};
  const data = entries.slice().sort((a,b) => b.count - a.count);
  const total = data.reduce((s,d) => s + d.count, 0);
  const max = Math.max(...data.map(d => d.count), 1);
  const colors = opts.colors || ["var(--seq-500)"];
  const rowH = opts.rowH || 34;
  const barH = opts.barH || 20;
  const padL = opts.padL || 100, padR = opts.padR || 60;
  const maxChars = opts.labelMaxChars || Math.max(6, Math.floor((padL - 10) / ((opts.labelSize||12) * 0.6)));
  const w = 480;
  const h = data.length * rowH + 10;
  const plotW = w - padL - padR;

  let rows = "";
  data.forEach((d, i) => {
    const barW = (d.count / max) * plotW;
    const y = i * rowH + (rowH - barH) / 2;
    const pct = total ? ((d.count/total)*100).toFixed(0) : 0;
    const color = colors[i % colors.length];
    const shortName = truncateLabel(d.name, maxChars);
    rows += `<text class="cat-label" x="${padL-8}" y="${y+barH*0.7}" text-anchor="end" style="font-size:${opts.labelSize||12}px"><title>${escapeHtml(d.name)}</title>${escapeHtml(shortName)}</text>`;
    rows += `<rect class="bar" x="${padL}" y="${y}" width="${Math.max(barW,2)}" height="${barH}" rx="${Math.min(4,barH/4)}"
              style="fill:${color}" data-name="${escapeHtml(d.name)}" data-v="${d.count}" data-pct="${pct}"></rect>`;
    if (opts.showAllLabels || i === 0) {
      rows += `<text class="value-label" x="${padL + barW + 8}" y="${y+barH*0.7}">${fmt(d.count)}${opts.showPct ? ' ('+pct+'%)' : ''}</text>`;
    }
  });

  container.innerHTML = `<svg width="100%" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMinYMin meet">${rows}</svg>`;
  container.querySelectorAll("rect.bar").forEach(rect => {
    const unit = opts.unit || "respostas";
    rect.addEventListener("mousemove", e => showTip(e, `${rect.dataset.name}: ${fmt(+rect.dataset.v)} ${unit}${opts.showPct ? ' ('+rect.dataset.pct+'%)' : ''}`));
    rect.addEventListener("mouseleave", hideTip);
  });
}

function toEntries(obj) {
  return Object.keys(obj).map(k => ({ name: k, count: obj[k] }));
}

// ---- session export / import (JSON) ----
const SESSION_EXPORT_SCHEMA = "dashboard-uso-ia/session-export";
const SESSION_EXPORT_VERSION = 1;

// bundles a session, its subagent sessions and every message of both
function buildSessionExport(data, sessionId) {
  const session = data.sessions.find(s => s.id === sessionId);
  if (!session) throw new Error(`Sessão "${sessionId}" não encontrada.`);
  const children = (session.childIds || [])
    .map(cid => data.sessions.find(s => s.id === cid))
    .filter(Boolean);
  const chats = {};
  [session].concat(children).forEach(s => { chats[s.id] = data.chats[s.id] || []; });
  return {
    schema: SESSION_EXPORT_SCHEMA,
    version: SESSION_EXPORT_VERSION,
    exportedAt: Date.now(),
    session, children, chats
  };
}

// validates an imported bundle and normalizes it to the shape renderSessionDetail expects
function parseSessionExport(raw) {
  let bundle;
  try {
    bundle = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (e) {
    throw new Error("Arquivo não é um JSON válido.");
  }
  if (!bundle || typeof bundle !== "object") throw new Error("JSON vazio ou inválido.");
  if (bundle.schema !== SESSION_EXPORT_SCHEMA) {
    throw new Error(`JSON não é uma exportação de sessão deste dashboard (schema esperado: "${SESSION_EXPORT_SCHEMA}").`);
  }
  if (bundle.version !== SESSION_EXPORT_VERSION) {
    throw new Error(`Versão de exportação não suportada: ${bundle.version} (esperada: ${SESSION_EXPORT_VERSION}).`);
  }
  const session = bundle.session;
  if (!session || !session.id) throw new Error('Campo "session" ausente ou sem id.');
  if (!bundle.chats || typeof bundle.chats !== "object") throw new Error('Campo "chats" ausente.');
  if (!Array.isArray(bundle.chats[session.id])) {
    throw new Error(`Nenhuma mensagem para a sessão "${session.id}" em "chats".`);
  }
  const children = Array.isArray(bundle.children) ? bundle.children.filter(c => c && c.id) : [];
  return {
    sessions: [session].concat(children),
    chats: bundle.chats,
    sessionId: session.id,
    exportedAt: bundle.exportedAt
  };
}

function downloadJson(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function safeFileSlug(s) {
  // NFD splits accents into combining marks; dropping non-ASCII then removes them
  return String(s || "sessao").toLowerCase()
    .normalize("NFD").replace(/[^\x00-\x7F]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "sessao";
}

// ---- session detail view (shared by session.html and analysis.html) ----
// opts: { sessions, chats, sessionId, els:{...}, onNavigate }
// onNavigate(id): when given, session links call it instead of pointing to session.html
function renderSessionDetail(opts) {
  const sessions = opts.sessions;
  const chats = opts.chats;
  const els = opts.els;
  const onNavigate = opts.onNavigate;
  const session = sessions.find(s => s.id === opts.sessionId);
  const messages = chats[opts.sessionId] || [];
  const el = key => document.getElementById(els[key]);

  if (!session) {
    el("title").textContent = "Sessão não encontrada";
    el("thread").innerHTML = `<p style="color:var(--text-muted)">Nenhuma sessão com id "${escapeHtml(opts.sessionId || "")}".</p>`;
    return;
  }

  function sessionLink(s, extraClass, label) {
    const text = escapeHtml(label || s.title);
    const cls = extraClass ? ` class="${extraClass}"` : "";
    if (onNavigate) return `<a href="#" data-nav-session="${escapeHtml(s.id)}"${cls}>${text}</a>`;
    return `<a href="session.html?id=${encodeURIComponent(s.id)}"${cls}>${text}</a>`;
  }
  function bindNav(container) {
    if (!onNavigate || !container) return;
    container.querySelectorAll("[data-nav-session]").forEach(a => {
      a.addEventListener("click", e => {
        e.preventDefault();
        onNavigate(a.dataset.navSession);
      });
    });
  }

  el("title").textContent = session.title;
  el("meta").innerHTML = [
    `<span class="badge">${escapeHtml(session.project)}</span>`,
    `<span class="badge">${fmtDate(session.timeCreated)}</span>`,
    `<span class="badge">${session.messageCount} mensagens</span>`,
    ...(session.agents || []).map(a => `<span class="badge">agente: ${escapeHtml(a)}</span>`),
    ...(session.models || []).map(m => `<span class="badge">modelo: ${escapeHtml(m)}</span>`),
    session.errorCount > 0 ? `<span class="badge error">${session.errorCount} erro(s)</span>` : ""
  ].join("");

  const parentEl = el("parentLink");
  if (parentEl) {
    const parent = session.parentId ? sessions.find(s => s.id === session.parentId) : null;
    parentEl.innerHTML = parent ? `↑ Sessão pai: ${sessionLink(parent)}` : "";
    bindNav(parentEl);
  }

  const kids = (session.childIds || []).map(cid => sessions.find(s => s.id === cid)).filter(Boolean);
  const childrenEl = el("children");
  if (childrenEl) {
    childrenEl.innerHTML = kids.length ? `<div style="font-size:13px;color:var(--text-secondary);margin-top:8px">
      Subagentes desta sessão:
      ${kids.map(k => sessionLink(k, "badge")).join(" ")}
    </div>` : "";
    bindNav(childrenEl);
  }

  // messages used for indicators = own session + direct subagent sessions (matches rollupStats scope)
  const rollupMessages = messages.concat(...kids.map(k => chats[k.id] || []));

  // ---- Model filter (drives both the chat thread and the indicators below) ----
  const allModels = Array.from(new Set(rollupMessages.map(m => m.model).filter(Boolean))).sort();
  const modelPalette = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--seq-500)", "var(--seq-700)"];
  const modelColors = {};
  allModels.forEach((m, i) => modelColors[m] = modelPalette[i % modelPalette.length]);
  let activeModels = new Set(allModels);

  function renderModelFilter() {
    const box = el("modelFilter");
    if (!box) return;
    if (allModels.length < 2) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="model-filter-row">
      <span class="model-filter-label">Filtrar por modelo:</span>
      ${allModels.map(m => `<button type="button" class="model-chip${activeModels.has(m) ? ' active' : ''}" data-model="${escapeHtml(m)}" style="--chip-color:${modelColors[m]}">${escapeHtml(m)}</button>`).join("")}
      <button type="button" class="model-chip model-chip-all" data-model-all="1">Todos</button>
    </div>`;
    box.querySelectorAll(".model-chip[data-model]").forEach(btn => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.model;
        if (activeModels.has(m) && activeModels.size > 1) activeModels.delete(m);
        else activeModels.add(m);
        renderModelFilter();
        renderIndicators();
        renderThread();
      });
    });
    box.querySelector("[data-model-all]").addEventListener("click", () => {
      activeModels = new Set(allModels);
      renderModelFilter();
      renderIndicators();
      renderThread();
    });
  }

  // ---- Indicators panel (tokens by agent + tools by call count and tokens) ----
  function computeStats(msgsList) {
    const tokensByAgent = {};
    const toolUsage = {}; // tool -> { count, input, output }
    const skillUsage = {};
    let messageCount = 0;
    const times = [];
    msgsList.forEach(m => {
      if (m.model && !activeModels.has(m.model)) return;
      messageCount++;
      if (m.time) times.push(m.time);
      if (m.role === "assistant") {
        const agent = m.agent || "(sem agente)";
        const tb = tokensByAgent[agent] || (tokensByAgent[agent] = { input: 0, output: 0, cacheRead: 0, messages: 0 });
        tb.messages++;
        if (m.tokens) { tb.input += m.tokens.input; tb.output += m.tokens.output; tb.cacheRead += m.tokens.cacheRead; }
      }
      const seenTools = new Set();
      (m.parts || []).forEach(p => {
        if (p.type !== "tool") return;
        const tu = toolUsage[p.tool] || (toolUsage[p.tool] = { count: 0, input: 0, output: 0 });
        tu.count++;
        if (!seenTools.has(p.tool)) {
          // token cost is per-message (not per-call), so attribute it once per distinct tool used in the message
          seenTools.add(p.tool);
          if (m.tokens) { tu.input += m.tokens.input; tu.output += m.tokens.output; }
        }
        if (p.tool === "skill" && p.skillName) skillUsage[p.skillName] = (skillUsage[p.skillName] || 0) + 1;
      });
    });
    const durationMs = times.length >= 2 ? Math.max(...times) - Math.min(...times) : 0;
    return { tokensByAgent, toolUsage, skillUsage, messageCount, durationMs };
  }

  function renderIndicators() {
    const box = el("indicators");
    if (!box) return;
    const stats = computeStats(rollupMessages);
    const hasKids = kids.length > 0;
    const durationMin = stats.durationMs ? (stats.durationMs / 60000).toFixed(1) : "0";
    const totalTokensIn = Object.values(stats.tokensByAgent).reduce((s,a) => s + a.input, 0);
    const totalTokensOut = Object.values(stats.tokensByAgent).reduce((s,a) => s + a.output, 0);
    const totalCache = Object.values(stats.tokensByAgent).reduce((s,a) => s + a.cacheRead, 0);

    const miniKpis = [
      { label: "Mensagens", value: stats.messageCount },
      { label: "Tokens entrada", value: fmt(totalTokensIn) },
      { label: "Tokens saída", value: fmt(totalTokensOut) },
      { label: "Cache lido", value: fmt(totalCache) },
      { label: "Duração", value: durationMin + " min" }
    ];

    box.innerHTML = `
      <h2>Indicadores desta sessão${hasKids ? ` <span style="font-weight:400;font-size:12px;color:var(--text-muted)">(incluindo ${kids.length} subagente${kids.length>1?'s':''})</span>` : ''}${activeModels.size < allModels.length ? ` <span style="font-weight:400;font-size:12px;color:var(--text-muted)">(filtrado por modelo)</span>` : ''}</h2>
      <div class="mini-kpi-row">
        ${miniKpis.map(k => `<div class="mini-kpi"><div class="label">${k.label}</div><div class="value">${k.value}</div></div>`).join("")}
      </div>
      <div class="indicators-grid">
        <div class="card chart-card">
          <h2>Tokens por agente</h2>
          <p class="subtitle">Consumo de entrada/saída/cache por agente atuante</p>
          <table data-table="agents"></table>
        </div>
        <div class="card chart-card">
          <h2>Ferramentas usadas</h2>
          <p class="subtitle">Chamadas e tokens consumidos por ferramenta (bash, read, grep, task…)</p>
          <table data-table="tools"></table>
        </div>
      </div>
      ${Object.keys(stats.skillUsage).length ? `
      <div class="card chart-card" style="margin-top:12px">
        <h2>Skills usadas</h2>
        <p class="subtitle">Skills executadas explicitamente nesta sessão</p>
        <div>${Object.keys(stats.skillUsage).map(name => `<span class="badge">${escapeHtml(name)} × ${stats.skillUsage[name]}</span>`).join(" ")}</div>
      </div>` : ''}
    `;

    const agentRows = Object.keys(stats.tokensByAgent)
      .map(a => Object.assign({ name: a }, stats.tokensByAgent[a]))
      .sort((a,b) => (b.input+b.output) - (a.input+a.output));
    let agentTableHtml = `<thead><tr><th>Agente</th><th class="num">Msgs</th><th class="num">Entrada</th><th class="num">Saída</th><th class="num">Cache</th></tr></thead><tbody>`;
    agentRows.forEach(a => {
      agentTableHtml += `<tr><td>${escapeHtml(a.name)}</td><td class="num">${a.messages}</td>
        <td class="num">${fmt(a.input)}</td><td class="num">${fmt(a.output)}</td><td class="num">${fmt(a.cacheRead)}</td></tr>`;
    });
    agentTableHtml += "</tbody>";
    box.querySelector('[data-table="agents"]').innerHTML = agentTableHtml;

    const toolRows = Object.keys(stats.toolUsage)
      .map(t => Object.assign({ name: t }, stats.toolUsage[t]))
      .sort((a,b) => b.count - a.count);
    const toolTable = box.querySelector('[data-table="tools"]');
    if (toolRows.length) {
      let toolTableHtml = `<thead><tr><th>Ferramenta</th><th class="num">Chamadas</th><th class="num">Tokens</th></tr></thead><tbody>`;
      toolRows.forEach(t => {
        toolTableHtml += `<tr><td>${escapeHtml(t.name)}</td><td class="num">${t.count}</td><td class="num">${fmt(t.input + t.output)}</td></tr>`;
      });
      toolTableHtml += "</tbody>";
      toolTable.innerHTML = toolTableHtml;
    } else {
      toolTable.innerHTML = `<tbody><tr><td style="color:var(--text-muted)">Nenhuma ferramenta usada${activeModels.size < allModels.length ? ' pelo(s) modelo(s) selecionado(s)' : ''}.</td></tr></tbody>`;
    }
  }

  const TOOL_LABELS = {
    bash: "Comando de terminal", read: "Leu arquivo", write: "Criou arquivo", edit: "Editou arquivo",
    grep: "Buscou texto", glob: "Buscou arquivos", task: "Executou subagente",
    todowrite: "Atualizou tarefas", webfetch: "Buscou página web", question: "Pergunta ao usuário",
    skill: "Executou skill"
  };

  function renderPart(p) {
    if (p.type === "text") {
      return escapeHtml(p.text).replace(/\n/g, "<br>");
    }
    if (p.type === "tool") {
      const label = TOOL_LABELS[p.tool] || p.tool;
      const failed = p.status === "error";
      const body = [p.input ? "Entrada:\n" + p.input : "", p.output ? "\nSaída:\n" + p.output : ""].join("");
      const childSession = p.childSessionId ? sessions.find(s => s.id === p.childSessionId) : null;
      const childLink = childSession
        ? `<div style="padding:6px 10px;border-top:1px solid var(--border)">
             ${sessionLink(childSession, null, "Ver sessão do subagente: " + childSession.title + " →")}
           </div>`
        : "";
      return `<details class="tool-call">
        <summary><span class="tool-dot" style="background:${failed ? 'var(--status-critical)' : 'var(--series-2)'}"></span>
        ${escapeHtml(label)}${failed ? ' (falhou)' : ''}</summary>
        <div class="tool-body">${escapeHtml(body.trim() || "(sem detalhes)")}</div>
        ${childLink}
      </details>`;
    }
    if (p.type === "patch") {
      return `<details class="tool-call">
        <summary><span class="tool-dot"></span>Alteração de arquivo</summary>
        <div class="tool-body">${escapeHtml(p.summary)}</div>
      </details>`;
    }
    return "";
  }

  function renderThread() {
    const box = el("thread");
    let html = "";
    let lastDay = null;
    messages.forEach(m => {
      if (m.model && !activeModels.has(m.model)) return; // hidden by filter
      if (m.time) {
        const day = fmtDateShort(m.time);
        if (day !== lastDay) {
          html += `<div class="day-divider">${day}</div>`;
          lastDay = day;
        }
      }
      if (m.role === "user" && (m.origin === "skill" || m.origin === "delegated")) {
        const textPart = m.parts.find(p => p.type === "text");
        const fullText = textPart ? textPart.text : "";
        const firstLine = fullText.split("\n")[0].replace(/^#\s*/, "").slice(0, 90);
        const isSkill = m.origin === "skill";
        html += `<div class="msg system">
          <div class="bubble">
            <details class="tool-call">
              <summary><span class="tool-dot" style="background:${isSkill ? 'var(--series-3)' : 'var(--series-1)'}"></span>
              ${isSkill ? 'Comando/skill executado' : 'Instrução recebida do orquestrador'}: ${escapeHtml(firstLine)}</summary>
              <div class="tool-body">${escapeHtml(fullText)}</div>
            </details>
          </div>
          <div class="meta">${fmtDate(m.time)}</div>
        </div>`;
        return;
      }
      const bodyParts = m.parts.map(renderPart).join("");
      if (!bodyParts && !m.error) return; // skip empty (pure step markers)
      const errorHtml = m.error ? `<div class="error-banner">${escapeHtml(m.error.name)}${m.error.message ? ': ' + escapeHtml(m.error.message) : ''}</div>` : "";
      const label = m.role === "user" ? "Você" : (m.agent || "");
      const modelTag = m.model ? `<span class="model-tag" style="background:${modelColors[m.model] || 'var(--text-muted)'}">${escapeHtml(m.model)}</span>` : "";
      html += `<div class="msg ${m.role}">
        <div class="bubble">${bodyParts}${errorHtml}</div>
        <div class="meta">${modelTag}${escapeHtml(label)}${label ? ' · ' : ''}${fmtDate(m.time)}</div>
      </div>`;
    });
    box.innerHTML = html || `<p style="color:var(--text-muted)">Sem conteúdo de chat nesta sessão${allModels.length ? ' (ou nenhuma mensagem do(s) modelo(s) selecionado(s))' : ''}.</p>`;
    bindNav(box);
  }

  renderModelFilter();
  renderIndicators();
  renderThread();
  return session;
}
