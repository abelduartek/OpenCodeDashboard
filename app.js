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

function renderNav(active) {
  const items = [
    { href: "index.html", label: "Dashboard", key: "dashboard" },
    { href: "sessions.html", label: "Sessões", key: "sessions" }
  ];
  const inner = items.map(i =>
    `<a href="${i.href}" class="${i.key === active ? 'active' : ''}">${i.label}</a>`
  ).join("");
  return `<nav class="topnav"><div class="inner">
    <span class="brand">Assistente IA — Uso</span>${inner}
    <a href="#" style="margin-left:auto;color:var(--text-muted)" onclick="if(window.resetDashboardDb)window.resetDashboardDb();return false;">Trocar banco</a>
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
