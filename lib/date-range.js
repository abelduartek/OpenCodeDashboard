// ---- date range filter (URL + localStorage + UI) ----
const DATE_RANGE_KEY = "dashboard-date-range";

function getDateRangeFromUrl() {
  const p = new URLSearchParams(location.search);
  const start = p.get("start");
  const end = p.get("end");
  if (start !== null && end !== null) {
    const s = parseInt(start, 10), e = parseInt(end, 10);
    if (!isNaN(s) && !isNaN(e)) return { start: s, end: e };
  }
  return null;
}

function getDateRangeFromStorage() {
  try {
    const raw = localStorage.getItem(DATE_RANGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return null;
}

function getFullDateRange(data) {
  if (!data || !data.sessions) return null;
  const dates = data.sessions.map(s => s.timeCreated).filter(Boolean);
  if (!dates.length) return null;
  return { start: Math.min(...dates), end: Math.max(...dates) };
}

function getDateRange(data) {
  return getDateRangeFromUrl() || getDateRangeFromStorage() || getFullDateRange(data);
}

function setDateRange(start, end) {
  localStorage.setItem(DATE_RANGE_KEY, JSON.stringify({ start, end }));
  const url = new URL(location.href);
  url.searchParams.set("start", String(start));
  url.searchParams.set("end", String(end));
  history.replaceState({}, "", url.toString());
}

function clearDateRange() {
  localStorage.removeItem(DATE_RANGE_KEY);
  const url = new URL(location.href);
  url.searchParams.delete("start");
  url.searchParams.delete("end");
  history.replaceState({}, "", url.toString());
}

function fmtDateInput(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDateInput(str) {
  if (!str) return null;
  const [y, m, day] = str.split("-").map(Number);
  if (!y || isNaN(m) || isNaN(day)) return null;
  return new Date(y, m - 1, day).getTime();
}

function filterAppDataByRange(data, range) {
  if (!range || !data || typeof range.start !== "number" || typeof range.end !== "number") return data;
  const { start, end } = range;
  const endOfDay = end + 86400000 - 1;
  const sessionIds = new Set();
  const filteredSessions = data.sessions.filter(s => {
    const t = s.timeCreated;
    const ok = t >= start && t <= endOfDay;
    if (ok) sessionIds.add(s.id);
    return ok;
  });
  const filteredChats = {};
  Object.keys(data.chats).forEach(sid => {
    if (sessionIds.has(sid)) filteredChats[sid] = data.chats[sid];
  });
  return { sessions: filteredSessions, chats: filteredChats };
}

function renderDateRangeBar(host) {
  host.innerHTML = `
    <div class="date-range-bar" id="dateRangeBar" style="display:none">
      <label>De <input type="date" id="dateRangeStart"></label>
      <label>até <input type="date" id="dateRangeEnd"></label>
      <button type="button" class="metric-btn active" id="dateRangeApply">Aplicar</button>
      <button type="button" class="metric-btn" id="dateRangeReset">Período completo</button>
    </div>`;
  return {
    bar: host.querySelector("#dateRangeBar"),
    startInput: host.querySelector("#dateRangeStart"),
    endInput: host.querySelector("#dateRangeEnd"),
    applyBtn: host.querySelector("#dateRangeApply"),
    resetBtn: host.querySelector("#dateRangeReset")
  };
}

/**
 * Mounts the date-range bar into `host`, filters `data`, and wires apply/reset.
 * Returns { data, range } for the initial render.
 * opts.onChange(filteredData, range) — called after apply/reset (pages may reload or re-render).
 */
function attachDateRange(host, data, opts) {
  opts = opts || {};
  if (!host) return { data: data, range: getDateRange(data) };

  const els = renderDateRangeBar(host);
  const range = getDateRange(data);
  const filtered = filterAppDataByRange(data, range);

  if (range) {
    els.startInput.value = fmtDateInput(range.start);
    els.endInput.value = fmtDateInput(range.end);
  }
  els.bar.style.display = "";

  els.applyBtn.addEventListener("click", () => {
    const s = parseDateInput(els.startInput.value);
    const e = parseDateInput(els.endInput.value);
    if (!s || !e || s > e) return;
    setDateRange(s, e);
    const next = { start: s, end: e };
    if (opts.onChange) opts.onChange(filterAppDataByRange(data, next), next);
  });

  els.resetBtn.addEventListener("click", () => {
    clearDateRange();
    const full = getFullDateRange(data);
    if (full) {
      els.startInput.value = fmtDateInput(full.start);
      els.endInput.value = fmtDateInput(full.end);
    }
    if (opts.onChange) opts.onChange(filterAppDataByRange(data, full), full);
  });

  return { data: filtered, range: range };
}
