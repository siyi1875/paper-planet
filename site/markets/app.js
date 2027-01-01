/* Market Currents — a cross-asset market monitor. */
(() => {
  "use strict";

  // ------------------------------------------------------------------ palette
  const POOL_COLORS = {
    usd: ["#68d1ac", "#3d9d83"], eur: ["#72b6df", "#467fa2"], cny: ["#e99785", "#ba695d"],
    jpy: ["#d5a9c3", "#a9779d"], gbp: ["#a9ca78", "#769851"],
    useq: ["#eea775", "#c57f58"], wleq: ["#dabf89", "#b2915f"], crypto: ["#aa9ee6", "#7f71bb"],
    ust: ["#79c7cf", "#4a9ba9"], gbond: ["#8b9dce", "#5d75a6"], gold: ["#e0bf64", "#bd9543"],
    cmdty: ["#be8976", "#8d5950"],
  };
  const GAIN = "#b8f2d2", LOSS = "#ffb3a5";

  // Layouts in virtual units. Wide = 1600×900, tall = 1000×1450.
  const LAYOUTS = {
    wide: {
      W: 1600, H: 900, well: [0.5, 0.07],
      pos: {
        eur: [0.09, 0.3], cny: [0.29, 0.29], usd: [0.5, 0.31], jpy: [0.71, 0.29], gbp: [0.9, 0.3],
        useq: [0.13, 0.57], crypto: [0.38, 0.53], gold: [0.6, 0.56], wleq: [0.85, 0.57],
        ust: [0.21, 0.81], gbond: [0.5, 0.81], cmdty: [0.8, 0.81],
      },
    },
    tall: {
      W: 1000, H: 1450, well: [0.5, 0.045],
      pos: {
        usd: [0.5, 0.215], eur: [0.15, 0.2], gbp: [0.87, 0.18], jpy: [0.2, 0.37], cny: [0.73, 0.35],
        useq: [0.3, 0.53], crypto: [0.8, 0.5], gold: [0.2, 0.7], wleq: [0.68, 0.67],
        ust: [0.21, 0.86], gbond: [0.56, 0.84], cmdty: [0.84, 0.79],
      },
    },
  };

  // ------------------------------------------------------------------ helpers
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
  const fmtT = (v) => (Math.abs(v) >= 1 ? `$${v.toFixed(2)}T` : `$${(v * 1000).toFixed(0)}B`);
  const fmtFlow = (v) => {
    const a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a === 0) return "$0";
    if (a < 0.0000005) return "<$1M";
    if (a >= 1) return `${s}$${a.toFixed(2)}T`;
    if (a >= 0.01) return `${s}$${(a * 1000).toFixed(0)}B`;
    if (a >= 0.001) return `${s}$${(a * 1000).toFixed(1)}B`;
    return `${s}$${(a * 1e6).toFixed(0)}M`;
  };
  const fmtSigned = (v) => (v > 0 ? "+" : "") + fmtFlow(v);
  const fmtPct = (v) => Math.abs(v) < .00005 ? "0.00%" : `${v > 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(2)}%`;
  const fmtDate = (iso, opts = { weekday: "short", month: "short", day: "numeric", year: "numeric" }) =>
    new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
  const shortDate = (iso) => fmtDate(iso, { month: "short", day: "numeric", year: "numeric" });
  const WINDOWS = { 1: "1D", 5: "1W", 21: "1M" };
  const ARCHIVED_GOLD_STORY = { inflow: "+$2.7B", assets: "−6%" };
  const shared = new URLSearchParams(location.search);
  const windowFromLink = Number(shared.get("window"));
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  // ------------------------------------------------------------------ state
  const S = {
    data: null, idx: 1, win: WINDOWS[windowFromLink] ? windowFromLink : 1, reports: {},
    pools: [], byId: {}, factors: {}, flowsAll: [], rain: [], evap: [],
    streams: [], net: 0, moved: 0,
    unit: "pct", paused: motion.matches, compare: null, hover: null, selected: null, playing: false, playTimer: null,
  };
  const well = { id: "well", x: 0, y: 0, radius: 8, color: GAIN };
  const wrap = $("fluidWrap"), canvas = $("fluid"), context = canvas.getContext("2d");
  const view = { dpr: 1, w: 0, h: 0 };
  const RESIZE_SECONDS = 0.48;
  const PACKET_SPEED = 66;
  const PACKET_SPACING = 96;
  let resizeAge = RESIZE_SECONDS, focusBlend = 0;
  let elapsed = 0, lastFrame = null, frameId = null, mapVisible = true;

  // ================================================================== data
  async function readData(file) {
    const response = await fetch(`data/${file}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function readSnapshot(force) {
    const endpoint = document.body.dataset.endpoint;
    if (endpoint) {
      try {
        const response = await fetch(endpoint + (force ? "?refresh=1" : ""), {cache:"no-store"});
        if (response.ok) return await response.json();
      } catch { /* A static preview still has a local snapshot. */ }
    }
    return readData("snapshot.json");
  }

  async function load(force = false) {
    const badge = $("liveBadge");
    if (badge.disabled) return;
    badge.disabled = true;
    const reports = readData("reports.json").then((data) => {
      S.reports = data;
      renderReportedData();
      if (S.selected?.id === "gold") renderPoolCard(S.selected);
    }).catch(() => {
      $("reportsStatus").textContent = Object.keys(S.reports).length
        ? "Unable to reload reports. Showing the last loaded releases."
        : "Published reports are temporarily unavailable.";
    });
    try {
      const data = await readSnapshot(force);
      const ids = new Set(data.pools?.map(p => p.id));
      if (!Number.isFinite(Date.parse(data.updated)) || !Array.isArray(data.dates) || data.dates.length < 22 ||
          !Object.keys(POOL_COLORS).every(id => ids.has(id)) ||
          data.pools.some(p => p.sizes?.length !== data.dates.length || p.sizes.some(v => !Number.isFinite(v) || v <= 0)) ||
          !data.factors?.length || data.factors.some(f => f.values?.length !== data.dates.length || !f.values.every(Number.isFinite))) {
        throw Error("Incomplete snapshot");
      }
      if (data.updated !== S.data?.updated) applySnapshot(data);
      const published = new Date(data.updated);
      $("liveText").textContent = `Data through ${fmtDate(data.dates.at(-1), { month: "short", day: "numeric" })}`;
      badge.title = `Market snapshot generated ${published.toISOString()}. Reload published data.`;
      badge.className = "live snapshot";
      if (Date.now() - published.getTime() > 48 * 3600000 || Date.now() - Date.parse(data.dates.at(-1)) > 4 * 86400000) {
        badge.classList.add("error");
        $("liveText").textContent = "Last data · " + shortDate(data.dates.at(-1));
      }
    } catch {
      $("liveText").textContent = S.data ? "Using last loaded snapshot" : "Snapshot unavailable";
      badge.className = "live error";
      if (!S.data) {
        $("storyText").textContent = "Market data is temporarily unavailable";
        $("briefPeriod").textContent = "Use the refresh button above to try again.";
        $("liveText").textContent = "Retry";
      }
    } finally {
      await reports;
      badge.disabled = false;
    }
  }

  function applySnapshot(data) {
    const initial = !S.data;
    const selectedId = initial ? shared.get("asset") : S.selected?.id;
    const previousDate = S.data?.dates[S.idx];
    const wasAtEnd = !S.data || S.idx === S.data.dates.length - 1;
    const compareId = initial ? shared.get("compare") : S.compare?.id;
    S.data = data;
    $("usM2Date").textContent = data.meta?.usM2Through
      ? `Last U.S. release in this snapshot covers ${reportPeriod(data.meta.usM2Through)}. Later dates hold this value constant.`
      : "Older snapshots may extrapolate the last monthly change.";
    S.hover = null;
    buildPools();
    S.selected = selectedId ? S.pools.find((pool) => pool.id === selectedId) || null : null;
    S.compare = S.selected && compareId !== selectedId ? S.pools.find(p => p.id === compareId) || null : null;
    $("rankings").hidden = Boolean(S.selected);
    $("poolCard").hidden = !S.selected;
    if (S.selected && initial) poolTrigger = S.selected.label;
    if (S.selected) S.selected.label.setAttribute("aria-pressed", "true");
    const slider = $("daySlider");
    slider.disabled = false;
    $("playBtn").disabled = false;
    document.querySelectorAll("#seg button").forEach((button) => { button.disabled = false; });
    slider.max = data.dates.length - 1;
    const sharedEnd = initial ? shared.get("date") : null;
    const targetDate = sharedEnd || (!wasAtEnd ? previousDate : null);
    const targetIndex = targetDate ? data.dates.indexOf(targetDate) : -1;
    S.idx = targetIndex > 0 ? targetIndex : data.dates.length - 1;
    if (initial && sharedEnd) {
      const start = data.dates[Math.max(0, S.idx - S.win)];
      const notice = $("sharedNotice");
      notice.textContent = targetIndex < 1
        ? "The linked date is outside available history. Showing the latest date."
        : shared.has("start") && shared.get("start") !== start
          ? "The linked comparison date is unavailable. Showing the available window."
          : "";
      if (S.idx < S.win) notice.textContent = "The linked window starts before available history. Showing the first complete window.";
      notice.hidden = !notice.textContent;
    }
    $("shareView").disabled = false;
    $("units").querySelectorAll("button").forEach(button => { button.disabled = false; });
    $("exploreGold").disabled = !S.byId.gold;
    syncWindowButtons();

    $("dateLast").textContent = fmtDate(data.dates.at(-1), { month: "short", day: "numeric" });
    setDay(S.idx);
  }

  function buildPools() {
    S.pools = S.data.pools.map((p) => {
      const [a, b] = POOL_COLORS[p.id] || ["#8b9cf6", "#6b7bd6"];
      return {
        ...p, color: a, color2: b, focusWeight: 0,
        impact: { shake: 0, velocity: 0, flash: 0, angle: 0 },
      };
    });
    S.byId = Object.fromEntries(S.pools.map((p) => [p.id, p]));
    S.factors = Object.fromEntries(S.data.factors.map((f) => [f.id, f]));
    buildLabels();
  }

  function buildLabels() {
    const box = $("labels");
    box.innerHTML = "";
    for (const p of [...S.pools, well]) {
      const el = document.createElement(p === well ? "div" : "button");
      el.className = "plabel" + (p === well ? " well" : "");
      el.innerHTML = `<span class="n"></span><span class="m"><span class="sz"></span><b></b></span>`;
      if (p !== well) {
        el.type = "button";
        el.setAttribute("aria-controls", "poolCard");
        el.setAttribute("aria-pressed", String(S.selected?.id === p.id));
        el.addEventListener("click", () => select(S.selected === p ? null : p, el));
        el.addEventListener("focus", () => { if (el.matches(":focus-visible")) setHover(p); });
        el.addEventListener("blur", () => setHover(null));
        el.addEventListener("mouseenter", () => setHover(p));
        el.addEventListener("mouseleave", () => setHover(null));
      }
      box.appendChild(el);
      p.label = el;
    }
  }

  // ================================================================== flows
  function computeDay() {
    const i = S.idx, j = Math.max(0, i - S.win);
    for (const p of S.pools) {
      p.delta = p.sizes[i] - p.sizes[j];
      p.pct = p.sizes[j] ? p.delta / p.sizes[j] : 0;
    }
    const routes = new Map();
    S.moved = 0;
    S.net = S.pools.reduce((sum, pool) => sum + pool.delta, 0);
    for (let day = j + 1; day <= i; day++) S.moved += allocateDay(day, routes);

    const totals = [...routes.values()].sort((a, b) => b.amt - a.amt);
    const flows = totals.filter(({ from, to }) => from !== well && to !== well);
    S.flowsAll = flows;
    S.rain = totals.filter(({ from }) => from === well);
    S.evap = totals.filter(({ to }) => to === well);

    well.color = S.net >= 0 ? GAIN : LOSS;
    const candidates = [...flows, ...S.rain, ...S.evap].sort((a, b) => a.amt - b.amt);
    const strongest = Math.max(0, ...candidates.map(({ amt }) => amt));
    S.streams = candidates.map((flow) => ({
      ...flow,
      weight: Math.sqrt(flow.amt / strongest),
      offset: (hash(flow.from.id + flow.to.id) >>> 0) % 91,
    }));
    for (const pool of [...S.pools, well]) pool.neighbors = new Set();
    for (const { from, to } of S.streams) {
      from.neighbors.add(to);
      to.neighbors.add(from);
    }
    resizeAge = 0;
    layout();
  }

  function allocateDay(day, routes) {
    const losses = [], gains = [];
    for (const pool of S.pools) {
      const change = pool.sizes[day] - pool.sizes[day - 1];
      if (change < 0) losses.push({ pool, amount: -change });
      if (change > 0) gains.push({ pool, amount: change });
    }
    const lost = losses.reduce((sum, entry) => sum + entry.amount, 0);
    const gained = gains.reduce((sum, entry) => sum + entry.amount, 0);
    const matched = Math.min(lost, gained);

    function add(from, to, amt) {
      const key = `${from.id}>${to.id}`;
      const existing = routes.get(key);
      if (existing) existing.amt += amt;
      else routes.set(key, { from, to, amt });
    }

    if (matched > 0) {
      for (const source of losses) {
        for (const sink of gains) {
          add(source.pool, sink.pool, matched * (source.amount / lost) * (sink.amount / gained));
        }
      }
    }
    if (gained > matched) {
      for (const { pool, amount } of gains) add(well, pool, (gained - matched) * amount / gained);
    }
    if (lost > matched) {
      for (const { pool, amount } of losses) add(pool, well, (lost - matched) * amount / lost);
    }
    return matched;
  }

  function setDay(i) {
    const min = Math.min(S.win, S.data.dates.length - 1);
    S.idx = clamp(i, min, S.data.dates.length - 1);
    $("daySlider").min = min;
    $("prevDay").disabled = S.idx === min;
    $("latestDay").disabled = $("nextDay").disabled = S.idx === S.data.dates.length - 1;
    $("dateFirst").textContent = fmtDate(S.data.dates[min], { month: "short", day: "numeric" });
    $("daySlider").value = S.idx;
    computeDay();
    renderPanels();
    drawNetBars();
  }

  function resize() {
    const { width, height } = wrap.getBoundingClientRect();
    const dpr = Math.min(width <= 606 ? 1.5 : 2, window.devicePixelRatio || 1);
    if (width !== view.w || height !== view.h || dpr !== view.dpr) {
      Object.assign(view, { w: width, h: height, dpr });
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      layout();
    }
    drawNetBars();
  }

  function layout() {
    const { w, h } = view;
    const L = w <= 606 ? LAYOUTS.tall : LAYOUTS.wide;
    const s = Math.min(w / L.W, h / L.H);

    document.body.classList.toggle("compact", w < 780 || h < 415);
    const start = Math.max(0, S.idx - S.win);
    const largest = Math.max(1, ...S.pools.map((pool) => pool.sizes.at(-1)));
    const maxRadius = clamp(58 * s, 16, 39);
    for (const pool of S.pools) {
      const [x, y] = L.pos[pool.id] || [0.5, 0.5];
      pool.x = x * w;
      pool.y = y * h;
      pool.baseRadius = Math.max(8, maxRadius * Math.sqrt(pool.sizes[start] / largest));
      // Amplify small moves while bounding large ones so nearby nodes stay clear.
      pool.targetRadius = pool.baseRadius * (1 + .28 * Math.tanh(pool.pct / .008));
      pool.radius = Math.max(pool.baseRadius, pool.targetRadius);
    }
    well.x = L.well[0] * w;
    well.y = L.well[1] * h;
    well.radius = clamp(17 * s, 6, 10);
    for (const stream of S.streams) buildRoute(stream);
    updateMapFocus();
  }

  function buildRoute(stream) {
    const { from, to } = stream;
    const dx = to.x - from.x, dy = to.y - from.y;
    // Use the same bend sign for both directions so reciprocal routes arc apart.
    const pair = from.id < to.id ? from.id + to.id : to.id + from.id;
    const bend = (hash(pair) & 1 ? 1 : -1) * 0.14;
    const cx = (from.x + to.x) / 2 - dy * bend;
    const cy = (from.y + to.y) / 2 + dx * bend;
    const distance = Math.hypot(dx, dy);
    const start = Math.min(0.4, (from.radius + 4) / Math.max(1, distance));
    const end = Math.max(0.6, 1 - (to.radius + 4) / Math.max(1, distance));

    // Sample the curve once. Cumulative distances keep pulses at a constant speed.
    const path = new Path2D(), points = [];
    let length = 0;
    for (let i = 0; i <= 24; i++) {
      const u = start + (end - start) * i / 24, m = 1 - u;
      const x = m * m * from.x + 2 * m * u * cx + u * u * to.x;
      const y = m * m * from.y + 2 * m * u * cy + u * u * to.y;
      if (i) {
        const previous = points[i - 1];
        length += Math.hypot(x - previous.x, y - previous.y);
        path.lineTo(x, y);
      } else {
        path.moveTo(x, y);
      }
      points.push({ x, y, length });
    }
    // Finish on the destination rim so the packet visibly lands on the asset.
    const last = points.at(-1);
    const angle = Math.atan2(last.y - to.y, last.x - to.x);
    const rim = (to === well ? to.radius : to.targetRadius) + 0.5;
    const x = to.x + Math.cos(angle) * rim;
    const y = to.y + Math.sin(angle) * rim;
    length += Math.hypot(x - last.x, y - last.y);
    path.lineTo(x, y);
    points.push({ x, y, length });
    Object.assign(stream, { path, points, length, impactAngle: angle });
  }

  function focusOf() { return S.hover || S.selected; }
  function easeFocus(value, target, blend) {
    const next = value + (target - value) * blend;
    return Math.abs(target - next) < 0.002 ? target : next;
  }

  function stepFocus(dt) {
    const focus = focusOf();
    // Ease from the current frame so changing targets never restarts the fade.
    const blend = motion.matches ? 1 : 1 - Math.exp(-dt / (focus ? 0.060 : 0.085));
    const target = focus ? 1 : 0;
    focusBlend = easeFocus(focusBlend, target, blend);
    let changing = focusBlend !== target;
    for (const pool of S.pools) {
      const goal = pool === focus ? 1 : 0;
      pool.focusWeight = easeFocus(pool.focusWeight, goal, blend);
      if (pool.focusWeight !== goal) changing = true;
    }
    return changing;
  }

  function updateMapFocus() {
    placeLabels();
    const focus = focusOf();
    const hint = $("focusHint");
    hint.textContent = focus ? focus.name : "Select an asset to explore its routes";
    if (focus) {
      for (const [side, name] of [["to", "in"], ["from", "out"]]) {
        const key = document.createElement("span");
        key.className = "key-" + name;
        key.textContent = S.streams.filter(f => f[side] === focus).length + " " + name;
        hint.append(key);
      }
    }
    requestFrame();
  }

  function setHover(pool) {
    if (S.hover === pool) return;
    S.hover = pool;
    updateMapFocus();
  }

  function drawMarker(stream, distance, size, packetRadius = 0) {
    const c = context, points = stream.points;
    const index = points.findIndex((point, i) => i > 0 && point.length >= distance);
    if (index < 1) return;
    const a = points[index - 1], b = points[index];
    const span = b.length - a.length;
    if (!span) return;
    const part = (distance - a.length) / span;
    const x = a.x + (b.x - a.x) * part, y = a.y + (b.y - a.y) * part;
    const dx = (b.x - a.x) / span, dy = (b.y - a.y) / span;
    c.beginPath();
    const wing = packetRadius ? 0 : size * 0.55;
    c.moveTo(x - dx * size - dy * wing, y - dy * size + dx * wing);
    c.lineTo(x, y);
    if (!packetRadius) c.lineTo(x - dx * size + dy * wing, y - dy * size - dx * wing);
    c.stroke();
    if (packetRadius) {
      c.fillStyle = c.strokeStyle;
      c.beginPath();
      c.arc(x, y, packetRadius, 0, Math.PI * 2);
      c.fill();
    }
  }

  function drawMap() {
    const c = context;
    if (!c || !S.data) return;
    const { w, h, dpr } = view;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.lineCap = "round";
    c.lineJoin = "round";
    for (const stream of S.streams) drawRoutePath(stream);
    // Place the soft highlight over crossed routes without a sudden change in draw order.
    if (focusBlend > 0) {
      for (const stream of S.streams) drawRouteHighlight(stream);
    }
    for (const stream of S.streams) drawRouteMarkers(stream);
    drawNode(well);
    for (const pool of S.pools) drawNode(pool);
    c.globalAlpha = 1;
  }

  function routeHighlight({ from, to }) {
    return Math.max(from.focusWeight || 0, to.focusWeight || 0);
  }

  function routeOpacity(stream) {
    return ((S.streams.length > 75 ? 0.10 : 0.19) + stream.weight * 0.6) * (1 - focusBlend * 0.65);
  }

  function packetOpacity(stream) {
    return Math.min(1, routeOpacity(stream) * 1.3 + routeHighlight(stream));
  }

  function stepImpacts(dt) {
    for (const pool of S.pools) {
      const impact = pool.impact;
      if (S.paused) {
        impact.shake = impact.velocity = impact.flash = 0;
        continue;
      }
      impact.velocity -= (420 * impact.shake + 24 * impact.velocity) * dt;
      impact.shake = clamp(impact.shake + impact.velocity * dt, -1.25, 1.25);
      impact.flash *= Math.exp(-dt / 0.10);
      if (impact.flash < 0.005) impact.flash = 0;
    }
    if (S.paused || !dt) return;

    for (const stream of S.streams) {
      if (stream.to === well || !stream.length) continue;
      const arrival = elapsed * PACKET_SPEED + stream.offset - stream.length;
      // A packet reaches the rim whenever this clock crosses a spacing boundary.
      if (Math.floor(arrival / PACKET_SPACING) <=
          Math.floor((arrival - dt * PACKET_SPEED) / PACKET_SPACING)) continue;

      const impact = stream.to.impact;
      const energy = packetOpacity(stream) * (0.45 + stream.weight * 0.55);
      impact.velocity = Math.max(-28, impact.velocity - (4 + energy * 22));
      if (energy >= impact.flash) {
        impact.flash = energy;
        impact.angle = stream.impactAngle;
      }
    }
  }

  function drawRoutePath(stream) {
    if (!stream.length) return;
    const c = context;
    c.strokeStyle = stream.from.color;
    c.globalAlpha = routeOpacity(stream);
    c.lineWidth = 0.7 + stream.weight * 1.65;
    c.stroke(stream.path);
  }

  function drawRouteMarkers(stream) {
    if (!stream.length) return;
    const c = context;
    const highlight = routeHighlight(stream);
    const markerOpacity = packetOpacity(stream);
    c.strokeStyle = stream.to.color;
    c.globalAlpha = markerOpacity;
    c.lineWidth = 0.9 + stream.weight * 0.5 + highlight * 0.45;
    drawMarker(stream, stream.length * 0.72, 3.5 + stream.weight * 2.5 + highlight);
    if (S.paused) return;
    c.strokeStyle = "#fffef9";
    c.lineWidth = 1.3 + stream.weight + highlight * 0.85;
    const phase = (elapsed * PACKET_SPEED + stream.offset) % PACKET_SPACING;
    for (let distance = phase; distance < stream.length; distance += PACKET_SPACING) {
      c.globalAlpha = markerOpacity * Math.min(1, distance / 10);
      drawMarker(stream, distance, 3 + stream.weight * 5, 1.2 + stream.weight * 0.75 + highlight * 0.45);
    }
  }

  function drawRouteHighlight(stream) {
    const highlight = routeHighlight(stream);
    if (!highlight || !stream.length) return;
    const c = context;
    c.strokeStyle = stream.to.focusWeight > stream.from.focusWeight ? "#aef4d2" : "#ffdda8";
    c.globalAlpha = highlight;
    c.lineWidth = 0.7 + stream.weight * 1.65 + highlight * 1.4;
    c.stroke(stream.path);
  }

  function drawNode(pool) {
    const c = context, { color, baseRadius, targetRadius, impact } = pool;
    const progress = motion.matches ? 1 : 1 - (1 - resizeAge / RESIZE_SECONDS) ** 3;
    const radius = pool === well ? pool.radius : baseRadius + (targetRadius - baseRadius) * progress;
    const weight = pool.focusWeight || 0;
    let related = weight;
    for (const neighbor of pool.neighbors || []) related = Math.max(related, neighbor.focusWeight || 0);
    const opacity = 1 - Math.max(0, focusBlend - related) * 0.48;
    c.globalAlpha = opacity;
    const flash = impact?.flash || 0;
    const halo = c.createRadialGradient(pool.x, pool.y, radius * .5, pool.x, pool.y, radius + 14);
    halo.addColorStop(0, color);
    halo.addColorStop(1, color + "00");
    c.globalAlpha = opacity * (.32 + weight * .45 + flash * .2);
    c.fillStyle = halo;
    c.beginPath();
    c.arc(pool.x, pool.y, radius + 14, 0, Math.PI * 2);
    c.fill();
    c.globalAlpha = opacity;
    c.fillStyle = "#0b2521";
    c.strokeStyle = pool.delta > 0 ? GAIN : pool.delta < 0 ? LOSS : color;
    const shake = impact?.shake || 0;
    const angle = impact?.angle || 0;
    const x = pool.x + Math.cos(angle) * shake;
    const y = pool.y + Math.sin(angle) * shake;
    c.lineWidth = 1 + weight + flash * 1.2;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    if (pool !== well && Math.abs(radius - baseRadius) > 1) {
      c.save();
      c.globalAlpha *= .42;
      c.strokeStyle = color;
      c.lineWidth = 1;
      c.setLineDash([2, 2]);
      c.beginPath();
      c.arc(x, y, baseRadius, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    c.fillStyle = color;
    c.globalAlpha = opacity * (.34 + .16 * weight);
    c.beginPath();
    c.arc(x, y, radius * 0.8, 0, Math.PI * 2);
    c.fill();

    if (flash > 0) {
      c.fillStyle = "#e4fff0";
      c.globalAlpha = opacity * flash * 0.53;
      c.fill();
      drawImpactSpark(x, y, radius, angle, opacity * flash);
    }

    c.fillStyle = color;
    c.globalAlpha = opacity;
    c.beginPath();
    c.arc(x, y, radius > 11 ? 3.3 : 2.3, 0, Math.PI * 2);
    c.fill();
  }

  function drawImpactSpark(x, y, radius, angle, brightness) {
    const c = context;
    c.strokeStyle = "#e4fff0";
    c.globalAlpha = Math.min(0.85, brightness);
    c.lineWidth = 1.3;
    c.beginPath();
    for (const offset of [-0.32, 0, 0.32]) {
      const dx = Math.cos(angle + offset), dy = Math.sin(angle + offset);
      const length = offset === 0 ? 5 : 3;
      c.moveTo(x + dx * (radius + 1), y + dy * (radius + 1));
      c.lineTo(x + dx * (radius + 1 + length), y + dy * (radius + 1 + length));
    }
    c.stroke();
  }

  function placeLabels() {
    const focus = focusOf();
    const labels = S.pools.map(p => [p, p.label.offsetWidth, p.label.offsetHeight]);
    for (const [pool, width, height] of labels) {
      const x = clamp(pool.x - width / 2, 4, Math.max(4, view.w - width - 4));
      const y = Math.min(pool.y + pool.radius + 7, view.h - height - 4);
      pool.label.style.transform = `translate(${x}px, ${y}px)`;
      pool.label.classList.toggle("dim", !!focus && pool !== focus && !pool.neighbors?.has(focus));
      pool.label.classList.toggle("pool-focus", pool === focus);
    }
    if (well.label) {
      well.label.style.transform = `translate(${Math.min(well.x + well.radius + 10, view.w - well.label.offsetWidth - 5)}px, ${well.y}px) translateY(-50%)`;
      well.label.classList.toggle("dim", !!focus && !well.neighbors?.has(focus));
    }
  }

  function updateLabelText() {
    for (const p of S.pools) {
      const el = p.label; if (!el) continue;
      el.querySelector(".n").textContent = p.name;
      el.querySelector(".sz").textContent = fmtT(p.sizes[S.idx]);
      const b = el.querySelector("b");
      b.textContent = fmtPct(p.pct); b.className = p.pct >= 0 ? "up" : "down";
    }
    if (well.label) {
      well.label.querySelector(".n").textContent = "Net tracked change";
      well.label.querySelector(".sz").textContent = "";
      const b = well.label.querySelector("b");
      b.textContent = fmtSigned(S.net); b.className = S.net >= 0 ? "up" : "down";
    }
    placeLabels();
  }

  // ================================================================== panels
  function renderPanels() {
    const d = S.data, i = S.idx;
    $("dateLabel").textContent = shortDate(d.dates[i]);
    $("daySlider").setAttribute("aria-valuetext", fmtDate(d.dates[i]));
    $("statTotal").textContent = `$${S.pools.reduce((s, p) => s + p.sizes[i], 0).toFixed(1)}T`;
    const m2Pools = ["usd", "eur", "cny", "jpy"].map((id) => S.byId[id]);
    const m2 = m2Pools.every(Boolean)
      ? fmtT(m2Pools.reduce((sum, pool) => sum + pool.sizes[i], 0))
      : null;
    $("statM2").textContent = m2 ?? "–";
    $("m2Subtotal").textContent = m2 ?? "unavailable (one or more pools are missing)";
    const net = $("statNet"); net.textContent = fmtSigned(S.net); net.className = "v " + (S.net >= 0 ? "up" : "down");
    $("statMoved").textContent = fmtFlow(S.moved);
    updateLabelText();

    const top = S.flowsAll.slice(0, 7), mx = top[0]?.amt || 1;
    $("currents").innerHTML = top.length ? top.map((f) => `
      <li><button class="route-pair" data-from="${f.from.id}" data-to="${f.to.id}" title="Compare ${f.from.name} with ${f.to.name}"><span class="route"><i class="dotc" style="background:${f.from.color}"></i><span>${f.from.name}</span>
      <span class="arrow">→</span><i class="dotc" style="background:${f.to.color}"></i><span>${f.to.name}</span></span>
      <span class="amt">${fmtFlow(f.amt)}</span>
      <span class="bar"><i style="width:${(100 * f.amt / mx).toFixed(1)}%;background:linear-gradient(90deg,${f.from.color},${f.to.color})"></i></span></button></li>`).join("")
      : `<li class="empty">No daily gains and losses were matched in this window.</li>`;

    renderRankings();
    renderWeather();
    renderStory();
    if (S.selected) renderPoolCard(S.selected);
  }

  function renderRankings() {
    const sorted = [...S.pools].sort((a, b) => b[S.unit] - a[S.unit]);
    const focusedPool = document.activeElement.closest(".pool-row")?.dataset.id;
    $("trendTitle").textContent = S.idx >= 21 ? "1M trend" : "Trend";
    $("windowLabel").textContent = WINDOWS[S.win] + " change";
    $("levels").innerHTML = sorted.map(p => {
      const history = p.sizes.slice(Math.max(0, S.idx - 21), S.idx + 1);
      const color = history.at(-1) === history[0] ? "#64716b" : history.at(-1) > history[0] ? "#268461" : "#bc584b";
      return `<li><button type="button" class="pool-row" data-id="${p.id}" aria-controls="poolCard">
        <i class="dotc" style="background:${p.color}"></i><span>${p.name}</span>
        ${spark(history, color)}
        <span class="pc ${p.pct > 0 ? "up" : p.pct < 0 ? "down" : ""}">${S.unit === "pct" ? fmtPct(p.pct) : fmtSigned(p.delta)}</span>
      </button></li>`;
    }).join("");
    if (focusedPool && S.byId[focusedPool]) $("levels").querySelector(`[data-id="${focusedPool}"]`)?.focus({ preventScroll: true });
  }

  function spark(values, color) {
    const v = values.filter(Number.isFinite);
    if (v.length < 2) return "";
    const mn = Math.min(...v), mx = Math.max(...v), rg = mx - mn || 1;
    const pts = v.map((y, k) => `${((k / (v.length - 1)) * 46).toFixed(1)},${(mx === mn ? 9 : 16 - ((y - mn) / rg) * 14).toFixed(1)}`).join(" ");
    const [lx, ly] = pts.split(" ").at(-1).split(",");
    return `<svg viewBox="0 0 46 18"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" opacity=".85"/><circle cx="${lx}" cy="${ly}" r="2" fill="${color}"/></svg>`;
  }

  function renderWeather() {
    const i = S.idx;
    $("indicatorPeriod").textContent = `${WINDOWS[S.win]} change through ${shortDate(S.data.dates[i])} · Rates in percentage points`;
    $("weather").innerHTML = S.data.factors.map((f) => {
      const v = f.values[i], prev = f.values[Math.max(0, i - S.win)], ch = v - prev;
      const fmt = (x) => (f.unit === "$" ? "$" : "") + x.toFixed(f.fmt) + (f.unit.startsWith("%") ? "%" : "");
      const flat = Math.abs(ch) < 1e-9;
      const digits = Math.abs(ch) < 1 ? 2 : f.fmt;
      const magnitude = Math.abs(ch).toFixed(digits);
      const good = ch > 0;
      const color = flat ? "#586861" : good ? "#23714e" : "#a13e40";
      return `<div class="wx"><div class="k">${f.name}</div><div class="v">${fmt(v)}</div>
        <div class="d ${flat ? "flat" : good ? "up" : "down"}">${flat ? "flat" : Math.abs(ch) < .005 ? (ch > 0 ? "up &lt;0.01" : "down &lt;0.01") : (ch > 0 ? "+" : "−") + magnitude}</div>

        ${spark(f.values.slice(Math.max(0, i - 21), i + 1), color)}</div>`;
    }).join("");
  }

  function windowDates() {
    return [S.data.dates[Math.max(0, S.idx - S.win)], S.data.dates[S.idx]];
  }

  function renderStory() {
    const [start, end] = windowDates();
    $("briefPeriod").textContent = `${shortDate(start)} – ${shortDate(end)} · Estimated USD values`;
    const ranked = [...S.pools]
      .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    const first = ranked[0];
    const second = first && ranked.slice(1).find((pool) => Math.abs(pool.pct) >= 0.00005 && pool.pct * first.pct < 0);
    if (!first || Math.abs(first.pct) < 0.00005) {
      $("storyText").textContent = "Tracked markets barely moved";
      return;
    }
    const move = (pool) => `${pool.name} ${pool.pct > 0 ? "rose" : "fell"} ${fmtPct(Math.abs(pool.pct)).slice(1)}`;
    const lead = $("storyText");
    lead.textContent = move(first);
    if (second) {
      const contrast = document.createElement("em");
      contrast.textContent = move(second);
      lead.append(", ", contrast);
    }
  }

  function reportPeriod(period) {
    return period.length === 7
      ? fmtDate(`${period}-01`, { month: "long", year: "numeric" })
      : shortDate(period);
  }

  function writeReportValue(element, value, units = "usd") {
    element.className = value < 0 ? "down" : value > 0 ? "up" : "";
    if (units === "percent") {
      element.textContent = `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}%`;
    } else {
      const abs = Math.abs(value);
      const formatted = abs >= 1
        ? `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(abs)}B`
        : `${Math.round(abs * 1000)}M`;
      element.textContent = `${value > 0 ? "+" : value < 0 ? "−" : ""}$${formatted}`;
    }
  }

  function renderReportedData() {
    for (const key of ["ici", "treasury", "gold"]) {
      const report = S.reports[key];
      const container = $(`${key}Report`);
      container.hidden = !report;
      if (!report) continue;
      container.classList.toggle("stale", S.reports.failed?.includes(key) || false);
      const period = container.querySelector("time");
      period.dateTime = report.period;
      period.textContent = reportPeriod(report.period);
      container.querySelector("a").href = report.url;
      for (const value of container.querySelectorAll("[data-value]")) {
        writeReportValue(value, report.values[value.dataset.value]);
      }
      container.hidden = false;
    }
    const names = { ici: "ICI", treasury: "U.S. Treasury", gold: "World Gold Council" };
    const unavailable = (S.reports.failed || []).map((key) => names[key]).filter(Boolean);
    $("reportsStatus").textContent = unavailable.length
      ? `Could not refresh ${unavailable.join(", ")}. Showing the last available figures.`
      : S.reports.checkedAt ? `Sources checked ${shortDate(S.reports.checkedAt.slice(0, 10))} UTC.` : "";
  }

  function renderGoldReport(pool) {
    const { period, url, values } = S.reports.gold;
    $("pcGoldPeriod").dateTime = period;
    $("pcGoldPeriod").textContent = reportPeriod(period);
    $("pcGoldSource").href = url;
    $("pcGoldCoverage").textContent = S.reports.failed?.includes("gold")
      ? "Refresh failed. Showing the last available release."
      : "The ETF report and the selected map window have their own dates.";
    writeReportValue($("pcGoldFlow"), values.netFlow);
    $("pcGoldAssetsRow").hidden = !Number.isFinite(values.aumChange);
    if (Number.isFinite(values.aumChange)) writeReportValue($("pcGoldAssets"), values.aumChange, "percent");

    const monthStart = `${period}-01`;
    const after = new Date(`${monthStart}T00:00:00Z`);
    after.setUTCMonth(after.getUTCMonth() + 1);
    const nextMonth = after.toISOString().slice(0, 10);
    const dates = S.data.dates;
    const start = dates.findLastIndex((day) => day < monthStart);
    const end = dates.findLastIndex((day) => day < nextMonth);
    const hasMonth = start >= 0 && end > start && dates.at(-1) >= nextMonth && pool.sizes[start] > 0;
    const comparison = $("pcGoldCompare");
    comparison.hidden = !hasMonth;
    if (hasMonth) {
      const change = pool.sizes[end] / pool.sizes[start] - 1;
      comparison.textContent = `${reportPeriod(period)} COMEX price proxy ${fmtPct(change)} · ${shortDate(dates[start])} to ${shortDate(dates[end])}`;
    }
  }

  function renderPoolCard(p) {
    const i = S.idx;
    $("poolCard").hidden = false;
    $("pcSwatch").style.background = p.color;
    $("pcName").textContent = p.name;
    $("pcNote").textContent = p.note.includes(p.proxy) ? p.note : `${p.note} · ${p.proxy}`;
    $("pcSize").textContent = fmtT(p.sizes[i]);
    $("pcChgLabel").textContent = `Value change · ${WINDOWS[S.win]}`;
    const [start, end] = windowDates();
    $("pcPeriod").textContent = `${shortDate(start)} to ${shortDate(end)}`;
    $("pcReported").hidden = p.id !== "gold" || !S.reports.gold;
    if (p.id === "gold" && S.reports.gold) renderGoldReport(p);
    const c = $("pcChg"); c.innerHTML = `${fmtSigned(p.delta)} <small>${fmtPct(p.pct)}</small>`;
    c.className = "v " + (p.delta >= 0 ? "up" : "down");
    const picker = $("compareAsset");
    if (picker.dataset.asset !== p.id) {
      picker.dataset.asset = p.id;
      picker.replaceChildren(new Option("Choose asset", ""), ...S.pools.filter(q => q !== p).map(q => new Option(q.name, q.id)));
    }
    picker.value = S.compare?.id || "";
    drawComparison();
    const incoming = new Map(), outgoing = new Map();
    for (const f of S.flowsAll) {
      if (f.to === p) incoming.set(f.from, f.amt);
      if (f.from === p) outgoing.set(f.to, f.amt);
    }
    const amount = (q, map) => map.has(q) ? fmtFlow(map.get(q)) : "—";
    const total = q => (incoming.get(q) || 0) + (outgoing.get(q) || 0);
    const others = S.pools.filter(total).sort((a, b) => total(b) - total(a));
    const rain = S.rain.find(r => r.to === p), evap = S.evap.find(e => e.from === p);
    const activeRoute = document.activeElement.closest("[data-route]")?.dataset.route;
    $("pcRoutes").innerHTML = others.map(q => `
      <button class="flow-row" data-route="${q.id}" aria-label="Compare with ${q.name}, in ${amount(q,incoming)}, out ${amount(q,outgoing)}" aria-pressed="${S.compare === q}">
        <span>${q.name}</span><span>${amount(q,incoming)}</span><span>${amount(q,outgoing)}</span>
      </button>`).join("") + (rain || evap ? `
      <div class="flow-row unmatched"><span>Unmatched</span><span>${rain ? fmtFlow(rain.amt) : "—"}</span><span>${evap ? fmtFlow(evap.amt) : "—"}</span></div>` : "");
    if (!others.length && !rain && !evap) $("pcRoutes").textContent = "No modeled shifts in this window.";
    if (activeRoute) ($("pcRoutes").querySelector(`[data-route="${activeRoute}"]`) || picker).focus({preventScroll:true});
    $("compareResults").hidden = !S.compare;
    if (S.compare) {
      const q = S.compare;
      const gap = Math.abs((p.pct - q.pct) * 100);
      const leader = p.pct > q.pct ? p : q;
      $("compareResults").textContent = gap < .005
        ? `${WINDOWS[S.win]} · Change within 0.01 percentage points`
        : `${WINDOWS[S.win]} · ${leader.name} ahead by ${gap.toFixed(2)} percentage points`;
    }
  }

  // Normalize both histories to the same starting day and use a shared scale.
  function drawComparison() {
    const start = Math.max(0, S.idx - (S.win === 1 ? 21 : S.win));
    $("chartLabel").textContent = S.win === 1
      ? (S.idx < 21 ? "Available history" : "1M trend") + " · change since " + shortDate(S.data.dates[start])
      : WINDOWS[S.win] + " · change since " + shortDate(S.data.dates[start]);
    const series = [S.selected, S.compare].filter(Boolean).map((p, i) => ({
      name: p.name, color: i ? "#975414" : "#186650",
      values: p.sizes.slice(start, S.idx + 1).map(v => v / p.sizes[start] - 1),
    }));
    const values = series.flatMap(s => s.values);
    const low = Math.min(...values), high = Math.max(...values);
    const X = k => (k / (S.idx - start) * 300).toFixed(1);
    const Y = v => high === low ? 45 : (81 - (v - low) / (high - low) * 72).toFixed(1);
    const chart = $("pcSpark"), slider = $("inspectDay");
    chart.innerHTML = `<path d="M0 ${Y(0)}h300" stroke="#b6bfb6" stroke-dasharray="3 3"/>` +
      series.map(({values, color}, i) => `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" ${i ? 'stroke-dasharray="5 3"' : ''} points="${values.map((v,k) => X(k) + "," + Y(v)).join(" ")}"/>`).join("") +
      '<g id="cursor"></g>';
    slider.min = start;
    slider.max = S.idx;
    slider.value = S.idx;
    $("chartStart").textContent = shortDate(S.data.dates[start]);
    $("chartEnd").textContent = shortDate(S.data.dates[S.idx]);
    function inspect(index) {
      const k = index - start;
      slider.value = index;
      $("cursor").innerHTML = `<path d="M${X(k)} 0v90" stroke="#586861" stroke-opacity=".5"/>` +
        series.map(s => `<circle cx="${X(k)}" cy="${Y(s.values[k])}" r="3" fill="${s.color}"/>`).join("");
      $("chartLegend").innerHTML = series.map(s => `<span style="color:${s.color}">${s.name} ${fmtPct(s.values[k])}</span>`).join("");
      $("chartEnd").textContent = shortDate(S.data.dates[index]);
      slider.setAttribute("aria-valuetext", $("chartEnd").textContent + " " + $("chartLegend").innerText);
    }
    slider.oninput = () => inspect(+slider.value);
    slider.onpointermove = e => {
      if (e.pointerType === "mouse") inspect(start + Math.round(clamp(e.offsetX / slider.clientWidth, 0, 1) * (S.idx - start)));
    };
    slider.onpointerleave = e => { if (e.pointerType === "mouse" && !slider.matches(":focus-visible")) inspect(S.idx); };
    inspect(S.idx);
  }

  let poolTrigger = null;
  function select(p, trigger = null) {
    const card = $("poolCard");
    const restoreFocus = !p && card.contains(document.activeElement);
    if (p) stop();
    if (p !== S.selected) S.compare = null;
    S.selected = p;
    $("rankings").hidden = Boolean(p);
    S.hover = null;
    if (p) {
      poolTrigger = trigger;
      renderPoolCard(p);
    } else {
      card.hidden = true;
    }
    for (const pool of S.pools) pool.label.setAttribute("aria-pressed", String(pool === p));
    if (p) {
      $("poolCard").scrollTop = 0;
      $("poolClose").focus({preventScroll:true});
      if (matchMedia("(max-width: 940px)").matches || trigger === $("exploreGold") || trigger?.matches(".route-pair")) {
        $("poolCard").scrollIntoView({block:"start", behavior:motion.matches ? "instant" : "smooth"});
      }
    }
    updateMapFocus();
    if (restoreFocus) {
      const replacement = poolTrigger?.dataset.id && $("levels").querySelector(`[data-id="${poolTrigger.dataset.id}"]`);
      const target = poolTrigger?.isConnected ? poolTrigger : replacement;
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"nearest"});
    }
  }

  // net daily change bars behind the timeline scrubber
  function drawNetBars() {
    const c = $("netBars"); if (!S.data) return;
    const r = c.getBoundingClientRect(), dpr = view.dpr || 1;
    if (!r.width) return;
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = S.data.dates.length, nets = [0];
    for (let i = 1; i < n; i++) nets.push(S.pools.reduce((s, p) => s + p.sizes[i] - p.sizes[i - 1], 0));
    const mx = Math.max(1e-9, ...nets.map(Math.abs)), mid = r.height / 2, bw = r.width / Math.max(1, n - S.win);
    const lo = Math.max(1, S.idx - S.win + 1);
    for (let i = S.win; i < n; i++) {
      const h = Math.max(1, (Math.abs(nets[i]) / mx) * (mid - 2));
      const inWin = i >= lo && i <= S.idx;
      g.fillStyle = nets[i] >= 0 ? (inWin ? "rgba(35,113,78,.85)" : "rgba(35,113,78,.38)") : (inWin ? "rgba(161,62,64,.85)" : "rgba(161,62,64,.38)");
      const x = (i - S.win) * bw + bw * 0.18, w = Math.max(1, bw * 0.64);
      if (nets[i] >= 0) g.fillRect(x, mid - h, w, h); else g.fillRect(x, mid, w, h);
    }
    g.fillStyle = "rgba(25,43,37,.22)"; g.fillRect(0, mid - 0.5, r.width, 1);
  }

  const seg = $("seg");

  function syncWindowButtons() {
    for (const button of seg.querySelectorAll("button")) {
      const active = Number(button.dataset.win) === S.win;
      button.classList.toggle("on", active);
      button.setAttribute("aria-pressed", String(active));
    }
  }

  function viewLink() {
    const [start, date] = windowDates();
    const url = new URL(location.pathname, location.origin);
    url.search = new URLSearchParams({ start, date, window: S.win });
    if (S.selected) url.searchParams.set("asset", S.selected.id);
    if (S.compare) url.searchParams.set("compare", S.compare.id);
    return url.href;
  }

  function goldStoryLink() {
    const url = new URL(location.pathname, location.origin);
    url.hash = "gold-story";
    return url.href;
  }

  function showShareLink(url) {
    $("shareAddress").value = url;
    $("shareStatus").textContent = "";
    $("shareDialog").showModal();
    $("shareAddress").select();
  }

  async function copyShareLink() {
    const address = $("shareAddress");
    try {
      await navigator.clipboard.writeText(address.value);
      $("shareStatus").textContent = "Link copied.";
    } catch {
      address.select();
      $("shareStatus").textContent = "The address is selected. Use your device’s copy command.";
    }
  }

  $("goldStoryFlow").textContent = ARCHIVED_GOLD_STORY.inflow;
  $("goldStoryAssets").textContent = ARCHIVED_GOLD_STORY.assets;
  $("exploreGold").addEventListener("click", (event) => {
    if (S.byId.gold) select(S.byId.gold, event.currentTarget);
  });
  $("shareStory").addEventListener("click", () => showShareLink(goldStoryLink()));
  $("shareView").addEventListener("click", () => { stop(); showShareLink(viewLink()); });
  $("copyShareAddress").addEventListener("click", copyShareLink);
  if (location.hash === "#gold-story") $("gold-story").focus();

  // ================================================================== input
  function mapPoint(event) {
    const bounds = wrap.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function poolAt({ x, y }) {
    let best = null, bd = 1.25;
    for (const p of S.pools) {
      const d = Math.hypot(x - p.x, y - p.y) / Math.max(p.radius, 14);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  canvas.addEventListener("mousemove", (event) => {
    const pool = poolAt(mapPoint(event));
    setHover(pool);
    canvas.style.cursor = pool ? "pointer" : "default";
  });
  canvas.addEventListener("mouseleave", () => setHover(null));
  canvas.addEventListener("click", event => {
    const p = poolAt(mapPoint(event));
    select(p === S.selected ? null : p, p?.label);
  });
  function compare(id) {
    S.compare = S.byId[id] || null;
    renderPoolCard(S.selected);
  }
  $("currents").onclick = event => {
    const button = event.target.closest(".route-pair");
    if (!button) return;
    select(S.byId[button.dataset.from], button);
    compare(button.dataset.to);
  };
  $("compareAsset").onchange = event => compare(event.target.value);
  $("pcRoutes").onclick = event => {
    const id = event.target.closest("[data-route]")?.dataset.route;
    if (id) compare(id === S.compare?.id ? "" : id);
  };
  $("units").onclick = event => {
    const unit = event.target.dataset.unit;
    if (!unit || !S.data) return;
    S.unit = unit;
    for (const b of $("units").children) {
      b.classList.toggle("on", b.dataset.unit === unit);
      b.setAttribute("aria-pressed", String(b.dataset.unit === unit));
    }
    renderRankings();
  };
  $("prevDay").onclick = () => { stop(); setDay(S.idx - 1); };
  $("nextDay").onclick = () => { stop(); setDay(S.idx + 1); };
  $("latestDay").onclick = () => { stop(); setDay(S.data.dates.length - 1); };
  function syncMotion() {
    const button = $("motionToggle");
    button.title = S.paused ? "Resume flow animation" : "Pause flow animation";
    button.setAttribute("aria-label", button.title);
    button.classList.toggle("paused", S.paused);
    lastFrame = null;
    requestFrame();
  }
  $("motionToggle").onclick = () => { S.paused = !S.paused; syncMotion(); };
  syncMotion();
  $("levels").addEventListener("focusin", e => {
    if (e.target.matches(".pool-row:focus-visible")) setHover(S.byId[e.target.dataset.id]);
  });
  $("levels").addEventListener("focusout", () => setHover(null));
  $("poolClose").addEventListener("click", () => select(null));
  $("levels").addEventListener("click", (e) => { const row = e.target.closest(".pool-row"); if (row) select(S.byId[row.dataset.id], row); });
  $("levels").addEventListener("mouseover", (e) => { const row = e.target.closest(".pool-row"); setHover(row ? S.byId[row.dataset.id] : null); });
  $("levels").addEventListener("mouseleave", () => setHover(null));
  $("daySlider").addEventListener("input", (e) => { stop(); setDay(+e.target.value); });
  seg.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    stop();
    S.win = Number(b.dataset.win);
    syncWindowButtons();
    setDay(S.idx);
  }));
  $("playBtn").addEventListener("click", () => (S.playing ? stop() : play()));
  function play() {
    if (S.idx >= S.data.dates.length - 1) setDay(Math.max(1, S.data.dates.length - 40));
    S.playing = true;
    $("playBtn").classList.add("on");
    $("playBtn").setAttribute("aria-label", "Pause history");
    S.playTimer = setInterval(() => { if (S.idx >= S.data.dates.length - 1) return stop(); setDay(S.idx + 1); }, 1600);
  }
  function stop() {
    S.playing = false;
    clearInterval(S.playTimer);
    $("playBtn").classList.remove("on");
    $("playBtn").setAttribute("aria-label", "Play history");
  }
  $("liveBadge").addEventListener("click", () => load(true));
  $("aboutBtn").addEventListener("click", () => $("about").showModal());
  document.addEventListener("keydown", (e) => {
    if (!S.data || $("about").open || $("shareDialog").open) return;
    if (e.key === "Escape" && S.selected) return select(null);
    if (e.target.matches("input, select")) return;
    if (e.key === "ArrowLeft" && e.target.type !== "range") { stop(); setDay(S.idx - 1); }
    else if (e.key === "ArrowRight" && e.target.type !== "range") { stop(); setDay(S.idx + 1); }
    else if (e.key === " " && e.target === document.body) { e.preventDefault(); S.playing ? stop() : play(); }

  });

  function requestFrame() {
    if (frameId === null && mapVisible && !document.hidden) frameId = requestAnimationFrame(frame);
  }

  function frame(now) {
    frameId = null;
    if (!mapVisible || document.hidden) return;
    // Keep flow speed time-based while limiting mobile canvas work to 30 fps.
    if (view.w <= 606 && lastFrame !== null && !S.paused && now - lastFrame < 32) {
      requestFrame();
      return;
    }
    const dt = lastFrame === null ? 0 : Math.min(0.05, (now - lastFrame) / 1000);
    elapsed += dt;
    resizeAge = Math.min(RESIZE_SECONDS, resizeAge + dt);
    const changingFocus = stepFocus(dt);
    stepImpacts(dt);
    drawMap();
    const animating = (!S.paused && S.streams.length > 0) || changingFocus ||
      (!motion.matches && S.data && resizeAge < RESIZE_SECONDS);
    lastFrame = animating ? now : null;
    if (animating) requestFrame();
  }

  new IntersectionObserver(([entry]) => {
    mapVisible = entry.isIntersecting;
    lastFrame = null;
    requestFrame();
  }).observe(wrap);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    lastFrame = null;
    requestFrame();
  });
  motion.addEventListener("change", () => { S.paused = motion.matches; syncMotion(); });
  const observer = new ResizeObserver(resize);
  observer.observe(wrap);
  observer.observe($("netBars"));
  resize();
  async function loadNews() {
    if (document.body.dataset.endpoint) return;
    try {
      const response = await fetch("../data/events.json");
      if (!response.ok) return;
      const {events, day} = await response.json();
      if (/seed/i.test(day.edition + day.label)) return;
      const stories = events.filter(e => e.topic === "economy").slice(0, 3);
      $("economyNews").replaceChildren(...stories.map(e => {
        const link = document.createElement("a");
        link.href = "../#s-" + encodeURIComponent(e.id);
        const source = document.createElement("small");
        source.textContent = [e.place, e.source].filter(Boolean).join(" · ");
        link.append(source, e.title);
        return link;
      }));
      $("newsSection").hidden = !stories.length;
    } catch { /* The news edition is independent of market data. */ }
  }
  load();
  loadNews();
  setInterval(() => { if (!document.hidden) { load(); loadNews(); } }, 10 * 60 * 1000);
  document.fonts?.ready.then(() => {
    placeLabels();
    drawNetBars();
  });
})();
