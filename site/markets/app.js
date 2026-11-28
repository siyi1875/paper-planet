/* M2 Flow — a cross-asset market monitor. */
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
    if (a >= 1) return `${s}$${a.toFixed(2)}T`;
    if (a >= 0.01) return `${s}$${(a * 1000).toFixed(0)}B`;
    if (a >= 0.001) return `${s}$${(a * 1000).toFixed(1)}B`;
    return `${s}$${(a * 1e6).toFixed(0)}M`;
  };
  const fmtSigned = (v) => (v >= 0 ? "+" : "") + fmtFlow(v);
  const fmtPct = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(2)}%`;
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
    hover: null, selected: null, playing: false, playTimer: null,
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

  async function load() {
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
      const data = await readData("snapshot.json");
      if (data.updated !== S.data?.updated) applySnapshot(data);
      const published = new Date(data.updated);
      $("liveText").textContent = `Data through ${fmtDate(data.dates.at(-1), { month: "short", day: "numeric" })}`;
      badge.title = `Market snapshot generated ${published.toISOString()}. Reload published data.`;
      badge.className = "live snapshot";
    } catch {
      $("liveText").textContent = S.data ? "Using last loaded snapshot" : "Snapshot unavailable";
      badge.className = "live error";
      if (!S.data) $("storyText").textContent = "Market data is temporarily unavailable";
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
    S.data = data;
    S.hover = null;
    buildPools();
    S.selected = selectedId ? S.pools.find((pool) => pool.id === selectedId) || null : null;
    $("poolCard").hidden = !S.selected;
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
      notice.hidden = !notice.textContent;
    }
    $("shareView").disabled = false;
    $("exploreGold").disabled = !S.byId.gold;
    syncWindowButtons();
    $("dateFirst").textContent = fmtDate(data.dates[0], { month: "short", day: "numeric" });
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
        el.addEventListener("click", () => select(p, el));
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
    S.idx = clamp(i, 1, S.data.dates.length - 1);
    $("daySlider").value = S.idx;
    computeDay();
    renderPanels();
    drawNetBars();
  }

  function resize() {
    const { width, height } = wrap.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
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
    const L = w / h < 0.95 ? LAYOUTS.tall : LAYOUTS.wide;
    const s = Math.min(w / L.W, h / L.H);
    const ox = (w - L.W * s) / 2, oy = (h - L.H * s) / 2;
    document.body.classList.toggle("compact", s < 0.55);
    const start = Math.max(0, S.idx - S.win);
    const largest = Math.max(1, ...S.pools.map((pool) => pool.sizes.at(-1)));
    const maxRadius = clamp(52 * s, 14, 33);
    for (const pool of S.pools) {
      const [x, y] = L.pos[pool.id] || [0.5, 0.5];
      pool.x = ox + x * L.W * s;
      pool.y = oy + y * L.H * s;
      pool.baseRadius = Math.max(6, maxRadius * Math.sqrt(pool.sizes[start] / largest));
      // Amplify small moves while bounding large ones so nearby nodes stay clear.
      pool.targetRadius = pool.baseRadius * (1 + .28 * Math.tanh(pool.pct / .008));
      pool.radius = Math.max(pool.baseRadius, pool.targetRadius);
    }
    well.x = ox + L.well[0] * L.W * s;
    well.y = oy + L.well[1] * L.H * s;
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
    return (0.17 + stream.weight * 0.53) * (1 - focusBlend * 0.65);
  }

  function packetOpacity(stream) {
    return Math.min(1, routeOpacity(stream) * 1.3 + routeHighlight(stream));
  }

  function stepImpacts(dt) {
    for (const pool of S.pools) {
      const impact = pool.impact;
      if (motion.matches) {
        impact.shake = impact.velocity = impact.flash = 0;
        continue;
      }
      impact.velocity -= (420 * impact.shake + 24 * impact.velocity) * dt;
      impact.shake = clamp(impact.shake + impact.velocity * dt, -1.25, 1.25);
      impact.flash *= Math.exp(-dt / 0.10);
      if (impact.flash < 0.005) impact.flash = 0;
    }
    if (motion.matches || !dt) return;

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
    if (motion.matches) return;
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
    c.strokeStyle = "#d8f5e7";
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
    c.fillStyle = "#102923";
    c.strokeStyle = pool.delta > 0 ? GAIN : pool.delta < 0 ? LOSS : color;
    const shake = impact?.shake || 0;
    const angle = impact?.angle || 0;
    const flash = impact?.flash || 0;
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
    c.globalAlpha = opacity * 0.22;
    c.beginPath();
    c.arc(x, y, radius * 0.73, 0, Math.PI * 2);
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
    c.arc(x, y, radius > 11 ? 2.6 : 1.7, 0, Math.PI * 2);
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
    for (const pool of S.pools) {
      if (!pool.label) continue;
      const x = clamp(pool.x - pool.label.offsetWidth / 2, 4, Math.max(4, view.w - pool.label.offsetWidth - 4));
      const y = Math.min(pool.y + pool.radius + 7, view.h - pool.label.offsetHeight - 4);
      pool.label.style.transform = `translate(${x}px, ${y}px)`;
      pool.label.classList.toggle("dim", !!focus && pool !== focus && !pool.neighbors?.has(focus));
      pool.label.classList.toggle("pool-focus", pool === focus);
    }
    if (well.label) {
      well.label.style.transform = `translate(${well.x + well.radius + 10}px, ${well.y}px) translateY(-50%)`;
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
    const d = S.data, i = S.idx, j = Math.max(0, i - S.win);
    $("dateLabel").textContent = fmtDate(d.dates[i]) + (S.win > 1 ? ` · vs ${fmtDate(d.dates[j], { month: "short", day: "numeric" })}` : "");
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
      <li><div class="route"><i class="dotc" style="background:${f.from.color}"></i><span>${f.from.name}</span>
      <span class="arrow">→</span><i class="dotc" style="background:${f.to.color}"></i><span>${f.to.name}</span></div>
      <span class="amt">${fmtFlow(f.amt)}</span>
      <div class="bar"><i style="width:${(100 * f.amt / mx).toFixed(1)}%;background:linear-gradient(90deg,${f.from.color},${f.to.color})"></i></div></li>`).join("")
      : `<li class="empty">No daily gains and losses were matched in this window.</li>`;

    const sorted = [...S.pools].sort((a, b) => b.pct - a.pct);
    const focusedPool = document.activeElement.closest(".pool-row")?.dataset.id;
    $("levels").innerHTML = sorted.map((p) => `
      <li><button type="button" class="pool-row" data-id="${p.id}" aria-controls="poolCard" aria-pressed="${S.selected === p}">
        <i class="dotc" style="background:${p.color}"></i><span>${p.name}</span>
        <span class="sz">${fmtT(p.sizes[i])}</span><span class="pc ${p.pct >= 0 ? "up" : "down"}">${fmtPct(p.pct)}</span>
      </button></li>`).join("");
    if (focusedPool && S.byId[focusedPool]) $("levels").querySelector(`[data-id="${focusedPool}"]`)?.focus({ preventScroll: true });

    renderWeather();
    renderStory();
    if (S.selected) renderPoolCard(S.selected);
  }

  function spark(values, color) {
    const v = values.filter(isFinite);
    if (v.length < 2) return "";
    const mn = Math.min(...v), mx = Math.max(...v), rg = mx - mn || 1;
    const pts = v.map((y, k) => `${((k / (v.length - 1)) * 46).toFixed(1)},${(16 - ((y - mn) / rg) * 14).toFixed(1)}`).join(" ");
    const [lx, ly] = pts.split(" ").at(-1).split(",");
    return `<svg viewBox="0 0 46 18"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" opacity=".85"/><circle cx="${lx}" cy="${ly}" r="2" fill="${color}"/></svg>`;
  }

  function renderWeather() {
    const i = S.idx;
    const say = {
      vix: (v) => v < 15 ? "Calm surface" : v < 20 ? "Light ripples" : v < 25 ? "Choppy" : v < 30 ? "Turbulent" : "Storm",
      tnx: (v) => v > 4.5 ? "Bonds pay richly" : v > 3.5 ? "Warm yields" : "Mild yields",
      dxy: (v, c) => c > 0 ? "Dollar pulling in" : c < 0 ? "Dollar easing" : "Dollar steady",
      oil: (v, c) => c > 0 ? "Energy pricier" : c < 0 ? "Energy cheaper" : "Energy steady",
      copper: (v, c) => c > 0 ? "Growth signal up" : c < 0 ? "Growth signal down" : "Growth steady",
      ffr: (v, c) => c > 0 ? "Policy tightening" : c < 0 ? "Policy easing" : "Policy on hold",
      m2yoy: (v) => v > 6 ? "Spring gushing" : v > 3 ? "Spring flowing" : v > 0 ? "Spring trickling" : "Spring drying",
    };
    $("weather").innerHTML = S.data.factors.map((f) => {
      const v = f.values[i], prev = f.values[Math.max(0, i - S.win)], ch = v - prev;
      const fmt = (x) => (f.unit === "$" ? "$" : "") + x.toFixed(f.fmt) + (f.unit.startsWith("%") ? "%" : "");
      const flat = Math.abs(ch) < 1e-9;
      const good = f.id === "vix" ? ch < 0 : ch > 0;
      const color = flat ? "#586861" : good ? "#23714e" : "#a13e40";
      return `<div class="wx"><div class="k">${f.name}</div><div class="v">${fmt(v)}</div>
        <div class="d ${flat ? "flat" : good ? "up" : "down"}">${flat ? "flat" : (ch > 0 ? "▲ " : "▼ ") + Math.abs(ch).toFixed(f.fmt)}</div>
        <div class="say">${(say[f.id] || (() => ""))(v, ch)}</div>
        ${spark(f.values.slice(Math.max(0, i - 60), i + 1), color)}</div>`;
    }).join("");
  }

  function windowDates() {
    return [S.data.dates[Math.max(0, S.idx - S.win)], S.data.dates[S.idx]];
  }

  function renderStory() {
    const [start, end] = windowDates();
    $("briefPeriod").textContent = `${shortDate(start)} to ${shortDate(end)} · Estimated USD value changes`;
    const ranked = S.pools.filter((pool) => pool.group !== "currency")
      .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    const first = ranked[0];
    const second = first && ranked.slice(1).find((pool) => Math.abs(pool.pct) >= 0.00005 && pool.pct * first.pct < 0);
    if (!first || Math.abs(first.pct) < 0.00005) {
      $("storyText").textContent = "Tracked markets barely moved";
      return;
    }
    const move = (pool) => `${pool.name} ${pool.pct > 0 ? "rose" : "fell"} ${fmtPct(Math.abs(pool.pct)).slice(1)}`;
    $("storyText").textContent = second
      ? `${move(first)} as ${move(second)}`
      : move(first);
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
      if (!report) continue;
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
      ? `Could not refresh ${unavailable.join(", ")}. Showing the last available figures for those sources.`
      : S.reports.checkedAt ? `Sources checked ${shortDate(S.reports.checkedAt.slice(0, 10))} UTC.` : "";
  }

  function renderGoldReport(pool) {
    const { period, url, values } = S.reports.gold;
    $("pcGoldPeriod").dateTime = period;
    $("pcGoldPeriod").textContent = reportPeriod(period);
    $("pcGoldSource").href = url;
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
    $("pcSwatch").style.background = `linear-gradient(135deg, ${p.color}, ${p.color2})`;
    $("pcName").textContent = p.name;
    $("pcNote").textContent = `${p.note}. Proxy: ${p.proxy}.`;
    $("pcSize").textContent = fmtT(p.sizes[i]);
    $("pcChgLabel").textContent = `Value change · ${WINDOWS[S.win]}`;
    const [start, end] = windowDates();
    $("pcPeriod").textContent = `${shortDate(start)} to ${shortDate(end)}`;
    $("pcReported").hidden = p.id !== "gold" || !S.reports.gold;
    if (p.id === "gold") {
      $("pcPeriod").textContent += ` · COMEX price proxy ${fmtPct(p.pct)}`;
      if (S.reports.gold) renderGoldReport(p);
    }
    const c = $("pcChg"); c.innerHTML = `${fmtSigned(p.delta)} <small>${fmtPct(p.pct)}</small>`;
    c.className = "v " + (p.delta >= 0 ? "up" : "down");
    const v = p.sizes, mn = Math.min(...v), mx = Math.max(...v), rg = mx - mn || 1;
    const X = (k) => (k / (v.length - 1)) * 300, Y = (y) => 62 - ((y - mn) / rg) * 52;
    const line = v.map((y, k) => `${k ? "L" : "M"}${X(k).toFixed(1)},${Y(y).toFixed(1)}`).join("");
    $("pcSpark").innerHTML = `<defs><linearGradient id="sg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${p.color}" stop-opacity=".45"/><stop offset="1" stop-color="${p.color}" stop-opacity="0"/></linearGradient>
      <linearGradient id="sl" x1="0" x2="1"><stop offset="0" stop-color="${p.color2}"/><stop offset="1" stop-color="${p.color}"/></linearGradient></defs>
      <path d="${line}L300,70L0,70Z" fill="url(#sg)"/>
      <path d="${line}" fill="none" stroke="url(#sl)" stroke-width="2" vector-effect="non-scaling-stroke"/>
      <line x1="${X(i)}" x2="${X(i)}" y1="0" y2="70" stroke="rgba(255,255,255,.35)" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>`;
    const li = (arr, key) => arr.length ? arr.slice(0, 5).map((f) => `<li><span class="n"><i style="background:${f[key].color}"></i>${f[key].name}</span><b>${fmtFlow(f.amt)}</b></li>`).join("") : "";
    const ins = S.flowsAll.filter((f) => f.to === p), outs = S.flowsAll.filter((f) => f.from === p);
    const rain = S.rain.find((r) => r.to === p), evap = S.evap.find((e) => e.from === p);
    const pin = li(ins, "from") + (rain ? `<li><span class="n"><i style="background:#ede9fe"></i>Unmatched gains</span><b>${fmtFlow(rain.amt)}</b></li>` : "");
    const pout = li(outs, "to") + (evap ? `<li><span class="n"><i style="background:#8b87b5"></i>Unmatched losses</span><b>${fmtFlow(evap.amt)}</b></li>` : "");
    $("pcIn").innerHTML = pin || `<li class="none">—</li>`;
    $("pcOut").innerHTML = pout || `<li class="none">—</li>`;
  }

  let poolTrigger = null;
  function select(p, trigger = null) {
    const card = $("poolCard");
    const restoreFocus = !p && card.contains(document.activeElement);
    S.selected = p;
    S.hover = null;
    if (p) {
      poolTrigger = trigger;
      renderPoolCard(p);
    } else {
      card.hidden = true;
    }
    for (const pool of S.pools) pool.label.setAttribute("aria-pressed", String(pool === p));
    $("levels").querySelectorAll(".pool-row").forEach((row) => {
      row.setAttribute("aria-pressed", String(row.dataset.id === p?.id));
    });
    if (p && trigger) $("poolClose").focus();
    updateMapFocus();
    if (restoreFocus) {
      const replacement = poolTrigger?.dataset.id && $("levels").querySelector(`[data-id="${poolTrigger.dataset.id}"]`);
      (poolTrigger?.isConnected ? poolTrigger : replacement)?.focus();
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
    const mx = Math.max(1e-9, ...nets.map(Math.abs)), mid = r.height / 2, bw = r.width / n;
    const lo = Math.max(1, S.idx - S.win + 1);
    for (let i = 1; i < n; i++) {
      const h = Math.max(1, (Math.abs(nets[i]) / mx) * (mid - 2));
      const inWin = i >= lo && i <= S.idx;
      g.fillStyle = nets[i] >= 0 ? (inWin ? "rgba(35,113,78,.85)" : "rgba(35,113,78,.38)") : (inWin ? "rgba(161,62,64,.85)" : "rgba(161,62,64,.38)");
      const x = i * bw + bw * 0.18, w = Math.max(1, bw * 0.64);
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
  $("shareView").addEventListener("click", () => showShareLink(viewLink()));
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
  canvas.addEventListener("click", (event) => select(poolAt(mapPoint(event))));
  $("poolClose").addEventListener("click", () => select(null));
  $("levels").addEventListener("click", (e) => { const row = e.target.closest(".pool-row"); if (row) select(S.byId[row.dataset.id], row); });
  $("levels").addEventListener("mouseover", (e) => { const row = e.target.closest(".pool-row"); setHover(row ? S.byId[row.dataset.id] : null); });
  $("levels").addEventListener("mouseleave", () => setHover(null));
  $("daySlider").addEventListener("input", (e) => { stop(); setDay(+e.target.value); });
  seg.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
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
  $("liveBadge").addEventListener("click", load);
  $("aboutBtn").addEventListener("click", () => $("about").showModal());
  document.addEventListener("keydown", (e) => {
    if (!S.data || $("about").open || $("shareDialog").open) return;
    if (e.target.tagName === "INPUT" && e.target.type !== "range") return;
    if (e.key === "ArrowLeft" && e.target.type !== "range") { stop(); setDay(S.idx - 1); }
    else if (e.key === "ArrowRight" && e.target.type !== "range") { stop(); setDay(S.idx + 1); }
    else if (e.key === " " && e.target === document.body) { e.preventDefault(); S.playing ? stop() : play(); }
    else if (e.key === "Escape") select(null);
  });

  function requestFrame() {
    if (frameId === null && mapVisible && !document.hidden) frameId = requestAnimationFrame(frame);
  }

  function frame(now) {
    frameId = null;
    if (!mapVisible || document.hidden) return;
    const dt = lastFrame === null ? 0 : Math.min(0.05, (now - lastFrame) / 1000);
    elapsed += dt;
    resizeAge = Math.min(RESIZE_SECONDS, resizeAge + dt);
    const changingFocus = stepFocus(dt);
    stepImpacts(dt);
    drawMap();
    const animating = !motion.matches && (S.streams.length > 0 || changingFocus ||
      (S.data && resizeAge < RESIZE_SECONDS));
    lastFrame = animating ? now : null;
    if (animating) requestFrame();
  }

  new IntersectionObserver(([entry]) => {
    mapVisible = entry.isIntersecting;
    lastFrame = null;
    requestFrame();
  }).observe(wrap);
  document.addEventListener("visibilitychange", () => {
    lastFrame = null;
    requestFrame();
  });
  motion.addEventListener("change", () => {
    lastFrame = null;
    requestFrame();
  });
  const observer = new ResizeObserver(resize);
  observer.observe(wrap);
  observer.observe($("netBars"));
  resize();
  load();
  setInterval(() => load(), 10 * 60 * 1000);
  document.fonts?.ready.then(() => {
    placeLabels();
    drawNetBars();
  });
})();
