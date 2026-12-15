"use strict";

/* Find a spot, projector screen. One drone view of the whole facility:
   the entrance with the gate, the road, and the three lots as one scene.
   Polls /api/screen once a second and animates what changed. */

const $ = (sel) => document.querySelector(sel);
const stage = $("#stage");
const lotsEl = $("#lots");
const NS = "http://www.w3.org/2000/svg";

const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const { esc, isBike, carSprite, bikeSprite } = window.Sprites;

const SCENE_W = 1460;
const SCENE_H = 800;
const GATE_X = 1190;
const GATE_Y = 760;
const PLAZA_Y = 430;

/* where each lot sits in the scene, and the road a car takes to get there */
const ZONES = {
  1: {
    rect: [30, 40, 660, 360],
    label: [30, 28],
    count: [690, 28],
    road: [[GATE_X, 790], [GATE_X, PLAZA_Y], [652, PLAZA_Y], [652, 195]],
  },
  2: {
    rect: [760, 40, 660, 360],
    label: [760, 28],
    count: [1420, 28],
    road: [[GATE_X, 790], [GATE_X, PLAZA_Y], [730, PLAZA_Y], [730, 195]],
  },
  3: {
    rect: [30, 480, 1070, 290],
    label: [30, 468],
    count: [1100, 468],
    road: [[GATE_X, 790], [GATE_X, 620], [1040, 620]],
  },
};

let known = new Map();  // plate -> {node, zone, bay, scale}
let labelNodes = {};    // zone_id -> {count, more}
let lastEventId = 0;
let firstPaint = true;
let qrDrawn = false;

/* ---------- lot geometry ---------- */

function bayList(zoneId) {
  const top = [];
  const bot = [];
  const narrow = [];
  if (zoneId === 1) {
    for (let i = 0; i < 10; i++) top.push({ x: 68 + i * 58, y: 105, a: 0, w: 56, bike: false });
    for (let i = 0; i < 10; i++) bot.push({ x: 68 + i * 58, y: 285, a: 180, w: 56, bike: false });
  } else if (zoneId === 2) {
    for (let i = 0; i < 10; i++) narrow.push({ x: 785 + i * 34, y: 105, a: 0, w: 30, bike: true });
    for (let i = 0; i < 10; i++) bot.push({ x: 798 + i * 58, y: 285, a: 180, w: 56, bike: false });
  } else {
    for (let i = 0; i < 10; i++) top.push({ x: 90 + i * 104, y: 545, a: 0, w: 100, bike: false });
    for (let i = 0; i < 10; i++) bot.push({ x: 90 + i * 104, y: 695, a: 180, w: 100, bike: false });
  }
  return { top, bot, narrow, all: narrow.concat(top, bot) };
}

/* alternate the two rows, so a half-full lot spreads out like a real one */
function interleave(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

function bayMarks(zoneId) {
  const zones = bayList(zoneId);
  const all = zones.all;
  return all.map((b) => {
    const depth = 90;
    return `<rect x="${b.x - b.w / 2}" y="${b.y - depth / 2}" width="${b.w}" height="${depth}"
      fill="none" stroke="#cfd6dc" stroke-opacity="${b.bike ? 0.4 : 0.5}" stroke-width="2.5"/>`;
  }).join("");
}

/* ---------- the one scene ---------- */

function sceneSvg(zones) {
  const z1 = ZONES[1];
  const z2 = ZONES[2];
  const z3 = ZONES[3];
  const rect = (z) => `<rect x="${z.rect[0]}" y="${z.rect[1]}" width="${z.rect[2]}" height="${z.rect[3]}"
    rx="14" fill="#22262b" stroke="#ffffff14"/>`;
  const label = (z, name) => `<text x="${z.label[0]}" y="${z.label[1]}" font-size="21" font-weight="600"
    fill="#ffffff">${esc(name)}</text>
    <text id="count-${z === z1 ? 1 : z === z2 ? 2 : 3}" x="${z.count[0]}" y="${z.count[1]}"
    font-size="21" font-weight="600" fill="#4fd68a" text-anchor="end"></text>
    <text id="more-${z === z1 ? 1 : z === z2 ? 2 : 3}" x="${z.rect[0] + z.rect[2] - 12}"
    y="${z.rect[1] + z.rect[3] - 12}" font-size="16" fill="#b9c4d0" text-anchor="end"
    style="display:none"></text>`;
  return `<svg id="scene-svg" viewBox="0 0 ${SCENE_W} ${SCENE_H}" preserveAspectRatio="xMidYMid meet">
    <rect x="0" y="0" width="${SCENE_W}" height="${SCENE_H}" fill="#0b1016"/>
    <!-- the road: plaza and the entrance -->
    <rect x="20" y="400" width="1420" height="60" fill="#2a2f35"/>
    <line x1="40" y1="430" x2="1420" y2="430" stroke="#cfd6dc" stroke-opacity=".14" stroke-width="3" stroke-dasharray="16 14"/>
    <rect x="1150" y="460" width="80" height="340" fill="#2a2f35"/>
    <line x1="1190" y1="480" x2="1190" y2="780" stroke="#cfd6dc" stroke-opacity=".14" stroke-width="3" stroke-dasharray="16 14"/>
    <!-- the lots, their aisles and the drives into the road -->
    ${rect(z1)}
    <rect x="40" y="150" width="640" height="90" fill="#2a2f35"/>
    <rect x="560" y="240" width="60" height="160" fill="#2a2f35"/>
    ${bayMarks(1)}
    ${rect(z2)}
    <rect x="770" y="150" width="640" height="90" fill="#2a2f35"/>
    <rect x="700" y="240" width="60" height="160" fill="#2a2f35"/>
    ${bayMarks(2)}
    ${rect(z3)}
    <rect x="40" y="590" width="1060" height="60" fill="#2a2f35"/>
    <rect x="1100" y="590" width="50" height="60" fill="#2a2f35"/>
    ${bayMarks(3)}
    ${label(z1, "Building 7 Underground Parking")}
    ${label(z2, "Motorcycle Parking")}
    ${label(z3, "Dormitory 3 Underground Parking")}
    <!-- the gate at the entrance -->
    <rect x="1240" y="712" width="44" height="56" rx="6" fill="#16202e" stroke="#ffffff22"/>
    <rect x="1247" y="720" width="30" height="14" rx="3" fill="#63a9ff" opacity=".45"/>
    <circle cx="${GATE_X - 40}" cy="${GATE_Y}" r="7" fill="#16202e" stroke="#63a9ff"/>
    <g transform="translate(${GATE_X - 40} ${GATE_Y})"><g class="arm">
      <rect x="0" y="-3" width="80" height="6" rx="3" fill="#e9ecee"/>
      <rect x="12" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="36" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="60" y="-3" width="12" height="6" fill="#ff6b5e"/>
    </g></g>
    <rect class="flash" x="0" y="0" width="${SCENE_W}" height="${SCENE_H}" fill="#ff6b5e"/>
    <g class="cars"></g>
    <g class="fx"></g>
  </svg>`;
}

function buildScene(zones) {
  lotsEl.textContent = "";
  lotsEl.innerHTML = sceneSvg(zones);
  labelNodes = {};
  for (const zone of zones) {
    labelNodes[zone.zone_id] = {
      count: document.getElementById("count-" + zone.zone_id),
      more: document.getElementById("more-" + zone.zone_id),
    };
  }
}

/* ---------- movement ---------- */

function lerp(a, b, k) { return a + (b - a) * k; }
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

function applyCar(node, frame) {
  const scale = node.dataset.scale;
  node.setAttribute("transform",
    `translate(${frame.x} ${frame.y}) rotate(${frame.a}) scale(${scale})`);
  // the plate stays readable: keep it level while the car turns
  const plateg = node.querySelector(".plateg");
  if (plateg) plateg.setAttribute("transform", "rotate(" + (-frame.a) + ")");
}

function tweenCar(node, frames, dur, onDone) {
  if (REDUCED || dur <= 0) {
    applyCar(node, frames[frames.length - 1]);
    if (onDone) onDone();
    return;
  }
  const start = performance.now();
  // timers, not requestAnimationFrame: the headless screenshots depend on it
  function step() {
    const t = Math.min(1, (performance.now() - start) / dur);
    const e = easeInOut(t);
    let i = 0;
    while (i < frames.length - 2 && e > frames[i + 1].o) i++;
    const f0 = frames[i];
    const f1 = frames[i + 1];
    const span = f1.o - f0.o || 1;
    const k = Math.min(1, Math.max(0, (e - f0.o) / span));
    applyCar(node, { x: lerp(f0.x, f1.x, k), y: lerp(f0.y, f1.y, k), a: lerp(f0.a, f1.a, k) });
    if (t < 1) setTimeout(step, 16);
    else if (onDone) onDone();
  }
  setTimeout(step, 16);
}

function makeCarNode(car, scale) {
  const node = document.createElementNS(NS, "g");
  node.setAttribute("class", "car" + (car.unpaid ? " unpaid" : ""));
  node.dataset.plate = car.plate_number;
  node.dataset.scale = String(scale);
  node.innerHTML = isBike(car.model)
    ? bikeSprite(car.color, car.plate_number)
    : carSprite(car.color, car.plate_number);
  return node;
}

function openGate(ms) {
  lotsEl.classList.add("open");
  clearTimeout(openGate.timer);
  openGate.timer = setTimeout(() => lotsEl.classList.remove("open"), ms || 2200);
}

function flashRed() {
  if (REDUCED) return;
  lotsEl.classList.remove("flash-red");
  void lotsEl.offsetWidth;
  lotsEl.classList.add("flash-red");
}

function roadFrames(zoneId, bay) {
  const road = ZONES[zoneId].road;
  const aisleY = road[road.length - 1][1];
  const steps = road.length + 2;  // road points, the aisle run, then the bay
  const frames = [{ x: GATE_X, y: 790, a: 0, o: 0 }];
  road.forEach((point, index) => {
    frames.push({ x: point[0], y: point[1], a: 0, o: (index + 1) / (steps - 1) });
  });
  frames.push({ x: bay.x, y: aisleY, a: 0, o: (steps - 1) / (steps - 1) - 0.15 });
  frames.push({ x: bay.x, y: bay.y, a: bay.a, o: 1 });
  return frames;
}

function driveIn(node, bay, zoneId) {
  applyCar(node, { x: GATE_X, y: 790, a: 0 });
  openGate();
  tweenCar(node, roadFrames(zoneId, bay), 1600);
}

function driveOut(info, onGone) {
  const frames = roadFrames(info.zone, info.bay).reverse()
    .map((f, i) => ({ ...f, o: 1 - f.o }));
  frames.push({ x: GATE_X, y: 830, a: 0, o: 1 });
  tweenCar(info.node, frames, 1200, onGone);
}

function moveCar(node, from, to, zoneId) {
  openGate();
  const road = ZONES[zoneId].road;
  const aisleY = road[road.length - 1][1];
  const frames = [
    { x: from.x, y: from.y, a: from.a, o: 0 },
    { x: from.x, y: aisleY, a: 0, o: 0.35 },
    { x: to.x, y: aisleY, a: 0, o: 0.7 },
    { x: to.x, y: to.y, a: to.a, o: 1 },
  ];
  tweenCar(node, frames, 1100);
}

/* ---------- guard ticket popping over a car ---------- */

function ticketPop(bay) {
  const fx = lotsEl.querySelector(".fx");
  const g = document.createElementNS(NS, "g");
  g.innerHTML = `
    <rect x="-30" y="-78" width="60" height="76" rx="4" fill="#f4f1e8" stroke="#14181c" stroke-width="2"/>
    <rect x="-30" y="-78" width="60" height="16" fill="#8a231b"/>
    <text x="0" y="-66" text-anchor="middle" font-size="11" font-weight="700" fill="#f4f1e8">TICKET</text>
    <line x1="-22" y1="-52" x2="22" y2="-52" stroke="#5c6068" stroke-width="2"/>
    <line x1="-22" y1="-42" x2="14" y2="-42" stroke="#5c6068" stroke-width="2"/>
    <line x1="-22" y1="-32" x2="18" y2="-32" stroke="#8a231b" stroke-width="3"/>`;
  g.setAttribute("transform", `translate(${bay.x} ${bay.y - 40}) scale(0)`);
  fx.appendChild(g);
  const start = performance.now();
  function step() {
    const t = Math.min(1, (performance.now() - start) / 250);
    const s = REDUCED ? 1 : easeInOut(t);
    g.setAttribute("transform", `translate(${bay.x} ${bay.y - 40}) scale(${s})`);
    if (t < 1) setTimeout(step, 16);
    else setTimeout(() => g.remove(), 3500);
  }
  setTimeout(step, 16);
}

/* ---------- gate events from the server ---------- */

function handleGateEvent(ev) {
  if (ev.result === "red") {
    const cars = lotsEl.querySelector(".cars");
    const node = makeCarNode({ color: ev.color, model: ev.model, unpaid: false }, 0.4);
    cars.appendChild(node);
    applyCar(node, { x: GATE_X, y: 740, a: 0 });
    flashRed();
    node.style.transition = "opacity 0.9s ease";
    setTimeout(() => { node.style.opacity = "0"; }, 16);
    tweenCar(node, [
      { x: GATE_X, y: 740, a: 0, o: 0 },
      { x: GATE_X, y: 830, a: 0, o: 1 },
    ], 900, () => node.remove());
    return;
  }
  if (ev.result === "green" || ev.result === "free") {
    openGate();
    return;
  }
  if (ev.result === "caught") {
    const info = known.get(ev.plate_number);
    if (info) {
      info.node.classList.add("unpaid");
      ticketPop(info.bay);
    }
  }
}

/* ---------- the once-a-second diff ---------- */

function applyScreen(data) {
  if (!labelNodes[1]) buildScene(data.zones);

  const parkedByZone = new Map();
  for (const car of data.parked_cars) {
    if (!parkedByZone.has(car.zone_id)) parkedByZone.set(car.zone_id, []);
    parkedByZone.get(car.zone_id).push(car);
  }

  const want = new Map();
  for (const zone of data.zones) {
    const cars = parkedByZone.get(zone.zone_id) || [];
    const bays = bayList(zone.zone_id);
    const mixed = interleave(bays.top, bays.bot);
    const bikeOrder = bays.narrow.concat(mixed);
    const carOrder = mixed.concat(bays.narrow);
    const taken = new Set();
    const sorted = cars.slice().sort((a, b) => a.plate_number.localeCompare(b.plate_number));
    const shown = sorted.slice(0, bays.all.length);
    for (const car of shown) {
      const order = isBike(car.model) ? bikeOrder : carOrder;
      let bay = null;
      for (const candidate of order) {
        if (!taken.has(candidate)) { bay = candidate; break; }
      }
      taken.add(bay);
      want.set(car.plate_number, { car, zone: zone.zone_id, bay });
    }
    const nodes = labelNodes[zone.zone_id];
    nodes.count.textContent = cars.length + " / " + zone.capacity;
    const overflow = cars.length - shown.length;
    nodes.more.style.display = overflow > 0 ? "" : "none";
    if (overflow > 0) nodes.more.textContent = "+" + overflow + " more";
  }

  for (const [plate, info] of Array.from(known)) {
    const w = want.get(plate);
    if (!w || w.zone !== info.zone) {
      known.delete(plate);
      const node = info.node;
      driveOut(info, () => node.remove());
    }
  }

  const carsLayer = lotsEl.querySelector(".cars");
  for (const [plate, w] of want) {
    const existing = known.get(plate);
    if (existing) {
      existing.node.classList.toggle("unpaid", w.car.unpaid);
      const moved = existing.bay.x !== w.bay.x || existing.bay.y !== w.bay.y
        || existing.bay.a !== w.bay.a;
      if (moved) {
        moveCar(existing.node, existing.bay, w.bay, w.zone);
      }
      existing.bay = w.bay;
    } else {
      const scale = isBike(w.car.model) ? 0.5 : 0.4;
      const node = makeCarNode(w.car, scale);
      carsLayer.appendChild(node);
      known.set(plate, { node, zone: w.zone, bay: w.bay });
      if (firstPaint) applyCar(node, { x: w.bay.x, y: w.bay.y, a: w.bay.a });
      else driveIn(node, w.bay, w.zone);
    }
  }

  if (firstPaint) {
    // do not replay the whole event history on the first paint
    if (data.gate_events.length) lastEventId = data.gate_events[data.gate_events.length - 1].id;
  }
  for (const ev of data.gate_events) {
    if (ev.id <= lastEventId) continue;
    lastEventId = ev.id;
    handleGateEvent(ev);
  }
  firstPaint = false;

  renderPanels(data);
}

/* ---------- side panels ---------- */

function renderPanels(data) {
  const bars = $("#bars");
  bars.textContent = "";
  const rows = data.violations_by_zone;
  if (rows.length === 0) {
    bars.innerHTML = '<p style="color:#5d6a77;font-size:15px">No violations yet.</p>';
  } else {
    let max = 1;
    for (const row of rows) max = Math.max(max, row.violation_count);
    for (const row of rows) {
      const line = document.createElement("div");
      line.className = "bar-row";
      line.innerHTML = `
        <span class="bar-name">${esc(row.zone_name)}</span>
        <span class="bar-count">${row.violation_count}</span>
        <span class="bar-track"><span class="bar-fill" style="width:${(row.violation_count / max) * 100}%"></span></span>`;
      bars.appendChild(line);
    }
  }

  const wanted = $("#wanted");
  wanted.textContent = "";
  if (data.most_wanted.length === 0) {
    wanted.innerHTML = '<li class="empty-item">Nobody. Clean records!</li>';
  } else {
    data.most_wanted.forEach((owner, index) => {
      const li = document.createElement("li");
      li.innerHTML = `
        <span class="rank">${index + 1}</span>
        <span>${esc(owner.first_name)} ${esc(owner.last_name)}</span>
        <span class="wamount">${money(owner.total_unpaid)}</span>`;
      wanted.appendChild(li);
    });
  }

  const ticker = $("#ticker");
  ticker.textContent = "";
  if (data.ticker.length === 0) {
    ticker.innerHTML = '<p style="color:#5d6a77;font-size:13px">Waiting for the first move…</p>';
  } else {
    for (const item of data.ticker) {
      const line = document.createElement("div");
      line.className = "tick-row";
      line.innerHTML = `
        <span class="tick-time">${item.ran_at.slice(11, 19)}</span>
        <span class="tick-dot ${item.outcome === "ok" ? "ok" : "bad"}"></span>
        <span class="tick-sql"></span>`;
      line.querySelector(".tick-sql").textContent = item.sql;
      line.querySelector(".tick-sql").title = item.sql;
      ticker.appendChild(line);
    }
  }

  $("#players").textContent = data.players + (data.players === 1 ? " player" : " players");
  if (!qrDrawn && data.play_url && typeof QRCode !== "undefined") {
    qrDrawn = true;
    new QRCode($("#qr"), { text: data.play_url, width: 114, height: 114, correctLevel: QRCode.CorrectLevel.M });
  }
}

function money(n) {
  const v = Math.round(n * 100) / 100;
  return "$" + (Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(2));
}

/* ---------- boot ---------- */

function fit() {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stage.style.transform = "translate(-50%, -50%) scale(" + scale + ")";
}
window.addEventListener("resize", fit);
fit();

async function tick() {
  try {
    const res = await fetch("/api/screen", { cache: "no-store" });
    applyScreen(await res.json());
  } catch (e) {
    /* keep the last frame, try again */
  }
  setTimeout(tick, 1000);
}

tick();