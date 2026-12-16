"use strict";

/* Find a spot, projector screen. One drone view of a full parking complex:
   the entrance and the exit, the road, three lots with aisles, the buildings,
   the trees and the lamps. Polls /api/screen once a second and animates. */

const $ = (sel) => document.querySelector(sel);
const stage = $("#stage");
const lotsEl = $("#lots");
const NS = "http://www.w3.org/2000/svg";

const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const { esc, isBike, carSprite, bikeSprite } = window.Sprites;

const SCENE_W = 1460;
const SCENE_H = 800;
const GATE_X = 1190;
const GATE_Y = 740;
const PLAZA_Y = 430;

/* where each lot sits in the scene, and the road a car takes to get there */
const ZONES = {
  1: {
    rect: [60, 75, 640, 320],
    sign: [80, 242, 688],
    full: [520, 243],
    road: [[GATE_X, 790], [GATE_X, PLAZA_Y], [692, PLAZA_Y], [692, 235]],
  },
  2: {
    rect: [760, 75, 600, 320],
    sign: [780, 242, 1348],
    full: [1100, 243],
    road: [[GATE_X, 790], [GATE_X, PLAZA_Y], [1342, PLAZA_Y], [1342, 235]],
  },
  3: {
    rect: [140, 470, 860, 320],
    sign: [160, 637, 988],
    full: [680, 637],
    road: [[GATE_X, 790], [GATE_X, PLAZA_Y], [975, PLAZA_Y], [975, 630]],
  },
};

let known = new Map();  // plate -> {node, zone, bay, scale}
let labelNodes = {};    // zone_id -> {count, more}
let lastEventId = 0;
let lastTickerId = 0;
let lastTickerKey = "";
let firstPaint = true;
let qrDrawn = false;

/* ---------- lot geometry ---------- */

function bayList(zoneId) {
  const top = [];
  const bot = [];
  const narrow = [];
  if (zoneId === 1) {
    for (let i = 0; i < 6; i++) top.push({ x: 130 + i * 100, y: 142, a: 0, w: 90, bike: false });
    for (let i = 0; i < 6; i++) bot.push({ x: 130 + i * 100, y: 327, a: 180, w: 90, bike: false });
  } else if (zoneId === 2) {
    // the moto lot has motorcycle bays only
    for (let i = 0; i < 6; i++) top.push({ x: 898 + i * 64, y: 142, a: 0, w: 60, bike: true });
    for (let i = 0; i < 6; i++) bot.push({ x: 898 + i * 64, y: 327, a: 180, w: 60, bike: true });
  } else {
    for (let i = 0; i < 8; i++) top.push({ x: 220 + i * 100, y: 537, a: 0, w: 90, bike: false });
    for (let i = 0; i < 8; i++) bot.push({ x: 220 + i * 100, y: 722, a: 180, w: 90, bike: false });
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
  const bays = bayList(zoneId).all;
  return bays.map((b) => {
    const depth = b.bike ? 100 : 135;
    return `<rect x="${b.x - b.w / 2}" y="${b.y - depth / 2}" width="${b.w}" height="${depth}"
      fill="none" stroke="#cfd6dc" stroke-opacity="${b.bike ? 0.4 : 0.5}" stroke-width="2.5"/>`;
  }).join("");
}

function trees(points) {
  return points.map(([x, y]) => `
    <circle cx="${x}" cy="${y}" r="17" fill="#16281d"/>
    <circle cx="${x - 4}" cy="${y - 4}" r="11" fill="#1d3a2c"/>
    <circle cx="${x - 6}" cy="${y - 6}" r="5" fill="#2c5240"/>`).join("");
}

function lamps(points) {
  return points.map(([x, y]) => `
    <circle cx="${x}" cy="${y}" r="12" fill="#fff3cf" opacity=".10"/>
    <circle cx="${x}" cy="${y}" r="4" fill="#fff3cf" opacity=".8"/>`).join("");
}

/* ---------- the one scene ---------- */

function sceneSvg(zones) {
  const z1 = ZONES[1];
  const z2 = ZONES[2];
  const z3 = ZONES[3];
  const rect = (z) => `<rect x="${z.rect[0]}" y="${z.rect[1]}" width="${z.rect[2]}" height="${z.rect[3]}"
    rx="14" fill="#22262b" stroke="#ffffff14"/>`;
  const walk = (z) => `<rect x="${z.rect[0] - 9}" y="${z.rect[1] - 9}" width="${z.rect[2] + 18}"
    height="${z.rect[3] + 18}" rx="18" fill="none" stroke="#2f363d" stroke-width="7"/>`;
  const sign = (zoneId, name) => {
    const z = ZONES[zoneId];
    return `<text x="${z.sign[0]}" y="${z.sign[1]}" font-size="20" font-weight="600"
      fill="#ffffff" opacity=".85">${esc(name)}</text>
    <text id="count-${zoneId}" x="${z.sign[2]}" y="${z.sign[1]}" font-size="20" font-weight="600"
      fill="#4fd68a" text-anchor="end"></text>
    <text id="full-${zoneId}" x="${z.full[0]}" y="${z.full[1]}" font-size="22" font-weight="700"
      fill="#ff6b5e" letter-spacing="3" text-anchor="middle" style="display:none">FULL</text>`;
  };
  return `<svg id="scene-svg" viewBox="0 0 ${SCENE_W} ${SCENE_H}" preserveAspectRatio="xMidYMid meet">
    <rect x="0" y="0" width="${SCENE_W}" height="${SCENE_H}" fill="#0b1016"/>
    <!-- grass and trees around the facility -->
    <rect x="0" y="460" width="26" height="340" fill="#132018"/>
    <rect x="1370" y="76" width="90" height="324" fill="#132018"/>
    <rect x="1240" y="470" width="220" height="330" fill="#132018"/>
    ${trees([[13, 500], [13, 570], [13, 640], [13, 710], [13, 770],
             [1415, 120], [1415, 200], [1415, 280], [1415, 360],
             [1290, 520], [1360, 560], [1290, 620], [1370, 660], [1300, 720], [1400, 750]])}
    <!-- the buildings -->
    <rect x="60" y="10" width="640" height="52" rx="8" fill="#16202e" stroke="#ffffff22"/>
    <text x="380" y="42" text-anchor="middle" font-size="22" font-weight="600"
      fill="#8b98a5" letter-spacing="4">BUILDING 7</text>
    <rect x="760" y="10" width="600" height="52" rx="8" fill="#16202e" stroke="#ffffff22"/>
    <text x="1060" y="42" text-anchor="middle" font-size="22" font-weight="600"
      fill="#8b98a5" letter-spacing="4">MOTORCYCLE SHED</text>
    <rect x="1010" y="470" width="130" height="300" rx="8" fill="#16202e" stroke="#ffffff22"/>
    <text x="1075" y="612" text-anchor="middle" font-size="20" font-weight="600"
      fill="#8b98a5" letter-spacing="3">DORM</text>
    <text x="1075" y="638" text-anchor="middle" font-size="20" font-weight="600"
      fill="#8b98a5" letter-spacing="3">3</text>
    <!-- sidewalks and the lot asphalt, under the roads -->
    ${walk(z1)}${rect(z1)}
    ${walk(z2)}${rect(z2)}
    ${walk(z3)}${rect(z3)}
    <!-- the roads: plaza, entrance, exit -->
    <rect x="20" y="400" width="1420" height="60" fill="#2a2f35"/>
    <line x1="40" y1="430" x2="1420" y2="430" stroke="#cfd6dc" stroke-opacity=".14" stroke-width="3" stroke-dasharray="16 14"/>
    <rect x="1150" y="460" width="80" height="340" fill="#2a2f35"/>
    <line x1="1190" y1="480" x2="1190" y2="700" stroke="#cfd6dc" stroke-opacity=".14" stroke-width="3" stroke-dasharray="16 14"/>
    <rect x="30" y="460" width="80" height="340" fill="#2a2f35"/>
    <line x1="70" y1="480" x2="70" y2="700" stroke="#cfd6dc" stroke-opacity=".14" stroke-width="3" stroke-dasharray="16 14"/>
    <path d="M1190 520 l14 22 h-28 z M1186 542 h8 v34 h-8 z" fill="#cfd6dc" opacity=".35"/>
    <path d="M70 660 l14 -22 h-28 z M66 604 h8 v34 h-8 z" fill="#cfd6dc" opacity=".35"/>
    <text x="70" y="760" text-anchor="middle" font-size="16" font-weight="600"
      fill="#8b98a5" letter-spacing="3">EXIT</text>
    <rect x="1150" y="716" width="80" height="4" fill="#cfd6dc" opacity=".5"/>
    <rect x="30" y="716" width="80" height="4" fill="#cfd6dc" opacity=".5"/>
    <!-- the lots, their aisles and the drives into the road -->
    <rect x="70" y="210" width="600" height="50" fill="#2a2f35"/>
    <rect x="672" y="260" width="40" height="140" fill="#2a2f35"/>
    ${bayMarks(1)}
    <rect x="770" y="210" width="580" height="50" fill="#2a2f35"/>
    <rect x="1322" y="260" width="40" height="140" fill="#2a2f35"/>
    ${bayMarks(2)}
    <rect x="150" y="605" width="800" height="50" fill="#2a2f35"/>
    <rect x="950" y="460" width="50" height="145" fill="#2a2f35"/>
    ${bayMarks(3)}
    ${sign(1, "Building 7 Underground Parking")}
    ${sign(2, "Motorcycle Parking")}
    ${sign(3, "Dormitory 3 Underground Parking")}
    <!-- the gates -->
    <rect x="1240" y="700" width="44" height="56" rx="6" fill="#16202e" stroke="#ffffff22"/>
    <rect x="1247" y="708" width="30" height="14" rx="3" fill="#63a9ff" opacity=".45"/>
    <circle cx="${GATE_X - 40}" cy="${GATE_Y}" r="7" fill="#16202e" stroke="#63a9ff"/>
    <g transform="translate(${GATE_X - 40} ${GATE_Y})"><g class="arm">
      <rect x="0" y="-3" width="80" height="6" rx="3" fill="#e9ecee"/>
      <rect x="12" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="36" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="60" y="-3" width="12" height="6" fill="#ff6b5e"/>
    </g></g>
    <circle cx="30" cy="${GATE_Y}" r="7" fill="#16202e" stroke="#63a9ff"/>
    <g transform="translate(30 ${GATE_Y})"><g class="arm">
      <rect x="0" y="-3" width="80" height="6" rx="3" fill="#e9ecee"/>
      <rect x="12" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="36" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="60" y="-3" width="12" height="6" fill="#ff6b5e"/>
    </g></g>
    ${lamps([[200, 393], [520, 393], [860, 393], [1300, 393], [200, 467], [520, 467], [860, 467], [1145, 560], [1145, 660]])}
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
      full: document.getElementById("full-" + zone.zone_id),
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
  frames.push({ x: bay.x, y: aisleY, a: 0, o: 0.85 });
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
  if (ev.result === "full") {
    const cars = lotsEl.querySelector(".cars");
    const node = makeCarNode({ color: ev.color, model: ev.model, unpaid: false }, 0.62);
    cars.appendChild(node);
    applyCar(node, { x: GATE_X, y: GATE_Y - 10, a: 0 });
    node.style.transition = "opacity 0.9s ease";
    setTimeout(() => { node.style.opacity = "0"; }, 700);
    tweenCar(node, [
      { x: GATE_X, y: GATE_Y - 10, a: 0, o: 0 },
      { x: GATE_X, y: GATE_Y - 10, a: 0, o: 0.4 },  // stops at the gate
      { x: GATE_X, y: 830, a: 0, o: 1 },            // and turns back
    ], 1300, () => node.remove());
    return;
  }
  if (ev.result === "red") {
    const cars = lotsEl.querySelector(".cars");
    const node = makeCarNode({ color: ev.color, model: ev.model, unpaid: false }, 0.62);
    cars.appendChild(node);
    applyCar(node, { x: GATE_X, y: GATE_Y - 20, a: 0 });
    flashRed();
    node.style.transition = "opacity 0.9s ease";
    setTimeout(() => { node.style.opacity = "0"; }, 16);
    tweenCar(node, [
      { x: GATE_X, y: GATE_Y - 20, a: 0, o: 0 },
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
    const spots = zone.spots || 20;
    const full = cars.length >= spots;
    nodes.count.textContent = cars.length + " / " + spots;
    nodes.count.setAttribute("fill", full ? "#ff6b5e" : "#4fd68a");
    nodes.full.style.display = full ? "" : "none";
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
      const scale = isBike(w.car.model) ? 0.8 : 0.62;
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

  renderTicker(data.ticker || []);

  $("#players").textContent = data.players + (data.players === 1 ? " player" : " players");
  if (!qrDrawn && data.play_url && typeof QRCode !== "undefined") {
    qrDrawn = true;
    new QRCode($("#qr"), { text: data.play_url, width: 168, height: 168, correctLevel: QRCode.CorrectLevel.M });
    const qrBig = $("#qr-big");
    if (qrBig) {
      new QRCode(qrBig, { text: data.play_url, width: 420, height: 420, correctLevel: QRCode.CorrectLevel.M });
    }
    const qrUrl = $("#qr-url");
    if (qrUrl) {
      qrUrl.textContent = data.play_url.replace(/^https?:\/\//, "");
    }
  }
}

/* ---------- SQL ticker: grouped operations, highlighted on the right ---------- */

function inferOpMeta(stmts) {
  const joined = stmts.map((s) => s.sql).join("\n");
  const hasRollback = stmts.some((s) => s.outcome === "rollback");
  const hasError = stmts.some((s) => s.outcome !== "ok");
  if (hasRollback) return { label: "ROLLBACK", tone: "bad" };
  if (hasError) return { label: "ERROR", tone: "bad" };
  if (/INSERT INTO violation/i.test(joined)) return { label: "TICKET", tone: "warn" };
  if (/INSERT INTO permit\b/i.test(joined)) return { label: "BUY PERMIT", tone: "ok" };
  if (/INSERT INTO parked/i.test(joined)) return { label: "PARK", tone: "ok" };
  if (/UPDATE violation SET paid = 1/i.test(joined)) return { label: "PAY FINES", tone: "ok" };
  if (/DELETE FROM parked WHERE plate_number/i.test(joined)) return { label: "LEAVE", tone: "info" };
  if (/DELETE FROM parked/i.test(joined)) return { label: "CLEAR LOT", tone: "warn" };
  if (/INSERT INTO vehicle/i.test(joined)) return { label: "REGISTER", tone: "info" };
  if (/UPDATE player SET plate_number = NULL/i.test(joined)) return { label: "SIGN OUT", tone: "info" };
  if (/UPDATE player SET plate_number/i.test(joined)) return { label: "TAKE CAR", tone: "info" };
  if (/FROM permit WHERE/i.test(joined)) return { label: "DENIED", tone: "bad" };
  if (/active_permits/i.test(joined)) return { label: "PERMIT CHECK", tone: "info" };
  return { label: "SQL", tone: "info" };
}

function groupTickerOps(rows) {
  // rows arrive newest-first; group consecutive rows that share the same timestamp
  const groups = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.ran_at === row.ran_at) {
      last.stmts.unshift(row); // keep execution order (oldest -> newest) inside each op
      last.maxId = Math.max(last.maxId, row.id || 0);
    } else {
      groups.push({
        ran_at: row.ran_at,
        maxId: row.id || 0,
        stmts: [row],
      });
    }
  }
  return groups;
}

function highlightSqlHtml(sql) {
  const escaped = esc(sql);
  return escaped
    .replace(/'([^']*)'/g, "<span class=\"sql-str\">'$1'</span>")
    .replace(/\b(SELECT|FROM|WHERE|JOIN|LEFT|INNER|ON|INSERT|INTO|VALUES|UPDATE|SET|DELETE|AND|OR|AS|CASE|WHEN|THEN|ELSE|END|BETWEEN|ORDER|BY|DESC|LIMIT|COUNT|SUM|NOT|NULL|CURRENT_DATE)\b/g,
      '<span class="sql-kw">$1</span>');
}

function buildOpCard(op, isLatest, isFresh) {
  const meta = inferOpMeta(op.stmts);
  const time = (op.ran_at || "").slice(11, 19);
  const card = document.createElement("div");
  card.className = "op-card"
    + (isLatest ? " op-latest" : " op-history")
    + " tone-" + meta.tone
    + (isFresh ? " op-fresh" : "");

  const head = document.createElement("div");
  head.className = "op-head";
  head.innerHTML = `
    <span class="op-badge tone-${meta.tone}">${esc(meta.label)}</span>
    <span class="op-time">${esc(time)}</span>
    <span class="op-count">${op.stmts.length} ${op.stmts.length === 1 ? "query" : "queries"}</span>`;
  card.appendChild(head);

  const body = document.createElement("div");
  body.className = "op-stmts";
  for (const item of op.stmts) {
    const line = document.createElement("div");
    line.className = "tick-row";
    line.innerHTML = `
      <span class="tick-dot ${item.outcome === "ok" ? "ok" : "bad"}"></span>
      <span class="tick-sql">${highlightSqlHtml(item.sql)}</span>`;
    line.querySelector(".tick-sql").title = item.sql;
    body.appendChild(line);
  }
  card.appendChild(body);
  return card;
}

function renderTicker(rows) {
  const ticker = $("#ticker");
  const topId = rows.length ? (rows[0].id || 0) : 0;
  const key = rows.length + ":" + topId + ":" + (rows[0] ? rows[0].ran_at : "");
  if (key === lastTickerKey && ticker.children.length > 0) return;

  const isNewOp = lastTickerId > 0 && topId > lastTickerId;
  lastTickerId = Math.max(lastTickerId, topId);
  lastTickerKey = key;

  ticker.textContent = "";
  if (rows.length === 0) {
    ticker.innerHTML = '<p class="ticker-empty">Waiting for the first move…</p>';
    return;
  }

  // Chronological top -> bottom, each next operation stepped further right
  const ops = groupTickerOps(rows).reverse();
  const STEP_PX = 115;
  const STEP_MOD = 6;
  ops.forEach((op, idx) => {
    const isLatest = idx === ops.length - 1;
    const card = buildOpCard(op, isLatest, isLatest && isNewOp && !REDUCED);
    card.style.marginLeft = ((idx % STEP_MOD) * STEP_PX) + "px";
    ticker.appendChild(card);
  });

  // Keep the newest operation at the bottom in view
  ticker.scrollTop = ticker.scrollHeight;
}

/* ---------- expandable half-screen SQL drawer ---------- */

const tickerCard = $("#ticker-card");
const tickerToggle = $("#ticker-toggle");

function setTickerExpanded(expanded) {
  if (!tickerCard || !tickerToggle) return;
  tickerCard.classList.toggle("expanded", expanded);
  tickerToggle.setAttribute("aria-expanded", expanded ? "true" : "false");
  tickerToggle.textContent = expanded ? "▼ Compact" : "▲ Half screen";
  const ticker = $("#ticker");
  if (ticker) requestAnimationFrame(() => { ticker.scrollTop = ticker.scrollHeight; });
}

if (tickerToggle) {
  tickerToggle.addEventListener("click", () => {
    setTickerExpanded(!tickerCard.classList.contains("expanded"));
  });
}

document.addEventListener("keydown", (e) => {
  if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
  if (e.key === "e" || e.key === "E") {
    setTickerExpanded(!tickerCard.classList.contains("expanded"));
  } else if (e.key === "Escape" && tickerCard && tickerCard.classList.contains("expanded")) {
    setTickerExpanded(false);
  }
});

function money(n) {
  const v = Math.round(n * 100) / 100;
  return "$" + (Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(2));
}

/* ---------- QR code enlarge modal ---------- */

const qrBtn = $("#qr-btn");
const qrDialog = $("#qr-dialog");

if (qrBtn && qrDialog) {
  qrBtn.addEventListener("click", () => {
    if (!qrDialog.open) qrDialog.showModal();
  });
  // Fallback for <dialog closedby="any"> when unsupported (e.g. Safari)
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    qrDialog.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e, qrDialog);
    });
    qrDialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e, qrDialog)) qrDialog.close();
    });
  }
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