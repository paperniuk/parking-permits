"use strict";

/* Find a spot, projector screen. Three top-down parking lots, drawn as SVG.
   Polls /api/screen once a second and animates what changed. */

const $ = (sel) => document.querySelector(sel);
const stage = $("#stage");
const lotsEl = $("#lots");
const NS = "http://www.w3.org/2000/svg";

const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const { esc, isBike, carScale, carSprite, bikeSprite } = window.Sprites;

const lots = new Map();   // zone_id -> {root, cars, fx, head, count, more}
const known = new Map();  // plate -> {node, zone, bay, scale}
let lastEventId = 0;
let firstPaint = true;
let qrDrawn = false;

/* ---------- lot geometry (viewBox 460 x 700) ---------- */

function bayList(zoneId) {
  const bike = zoneId === 2;
  const bays = [];
  if (bike) {
    for (let i = 0; i < 6; i++) bays.push({ x: 141, y: 40 + i * 36 + 15, a: -90, bike: true });
    for (let i = 0; i < 4; i++) bays.push({ x: 141, y: 240 + i * 52 + 23, a: -90, bike: false });
    for (let i = 0; i < 10; i++) bays.push({ x: 319, y: 40 + i * 52 + 23, a: 90, bike: false });
  } else {
    for (let i = 0; i < 10; i++) bays.push({ x: 141, y: 40 + i * 52 + 23, a: -90, bike: false });
    for (let i = 0; i < 10; i++) bays.push({ x: 319, y: 40 + i * 52 + 23, a: 90, bike: false });
  }
  return bays;
}

/* alternate the two columns, so a half-full lot spreads out like a real one */
function interleave(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

function bayMarks(bays) {
  return bays.map((b) => {
    const h = b.bike ? 30 : 46;
    const x = b.x < 230 ? 94 : 272;
    return `<rect x="${x}" y="${b.y - h / 2}" width="94" height="${h}" fill="none"
      stroke="#cfd6dc" stroke-opacity="${b.bike ? 0.4 : 0.5}" stroke-width="2.5"/>`;
  }).join("");
}

function lotSvg(zone) {
  const bays = bayList(zone.zone_id);
  return `<svg viewBox="0 0 460 700" preserveAspectRatio="xMidYMid meet">
    <rect x="6" y="6" width="448" height="688" rx="16" fill="#22262b" stroke="#ffffff14"/>
    <rect x="190" y="20" width="80" height="660" fill="#2a2f35"/>
    <line x1="230" y1="34" x2="230" y2="626" stroke="#cfd6dc" stroke-opacity=".14" stroke-width="3" stroke-dasharray="16 14"/>
    ${bayMarks(bays)}
    <rect x="286" y="620" width="40" height="54" rx="6" fill="#16202e" stroke="#ffffff22"/>
    <rect x="292" y="628" width="28" height="14" rx="3" fill="#63a9ff" opacity=".45"/>
    <circle cx="196" cy="648" r="7" fill="#16202e" stroke="#63a9ff"/>
    <g transform="translate(196 648)"><g class="arm">
      <rect x="0" y="-3" width="88" height="6" rx="3" fill="#e9ecee"/>
      <rect x="14" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="40" y="-3" width="12" height="6" fill="#ff6b5e"/>
      <rect x="66" y="-3" width="12" height="6" fill="#ff6b5e"/>
    </g></g>
    <rect class="flash" x="6" y="6" width="448" height="688" rx="16" fill="#ff6b5e"/>
    <g class="cars"></g>
    <g class="fx"></g>
  </svg>`;
}

function buildLots(zones) {
  lotsEl.textContent = "";
  for (const zone of zones) {
    const root = document.createElement("div");
    root.className = "lot";
    root.innerHTML = `
      <div class="lot-head">
        <span class="lot-name">${esc(zone.zone_name)}</span>
        <span class="lot-count"></span>
      </div>
      <span class="lot-more" hidden></span>
      ${lotSvg(zone)}`;
    lotsEl.appendChild(root);
    lots.set(zone.zone_id, {
      root,
      cars: root.querySelector(".cars"),
      fx: root.querySelector(".fx"),
      count: root.querySelector(".lot-count"),
      more: root.querySelector(".lot-more"),
      capacity: zone.capacity,
    });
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

function openGate(zoneId, ms) {
  const lot = lots.get(zoneId);
  if (!lot) return;
  lot.root.classList.add("open");
  clearTimeout(lot.openTimer);
  lot.openTimer = setTimeout(() => lot.root.classList.remove("open"), ms || 1900);
}

function flashRed(zoneId) {
  const lot = lots.get(zoneId);
  if (!lot || REDUCED) return;
  lot.root.classList.remove("flash-red");
  void lot.root.offsetWidth;
  lot.root.classList.add("flash-red");
}

function driveIn(node, bay, zoneId) {
  applyCar(node, { x: 230, y: 720, a: 0 });
  openGate(zoneId);
  tweenCar(node, [
    { x: 230, y: 720, a: 0, o: 0 },
    { x: 230, y: bay.y, a: 0, o: 0.6 },
    { x: bay.x, y: bay.y, a: bay.a, o: 1 },
  ], 1000);
}

function driveOut(info, onGone) {
  const bay = info.bay;
  tweenCar(info.node, [
    { x: bay.x, y: bay.y, a: bay.a, o: 0 },
    { x: 230, y: bay.y, a: 0, o: 0.4 },
    { x: 230, y: 760, a: 0, o: 1 },
  ], 900, onGone);
}

function moveCar(node, from, to) {
  openGate(lotZoneOf(node));
  tweenCar(node, [
    { x: from.x, y: from.y, a: from.a, o: 0 },
    { x: 230, y: from.y, a: 0, o: 0.35 },
    { x: 230, y: to.y, a: 0, o: 0.7 },
    { x: to.x, y: to.y, a: to.a, o: 1 },
  ], 1100);
}

function lotZoneOf(node) {
  for (const [zoneId, lot] of lots) {
    if (lot.cars.contains(node)) return zoneId;
  }
  return 1;
}

/* ---------- guard ticket popping over a car ---------- */

function ticketPop(zoneId, bay) {
  const lot = lots.get(zoneId);
  if (!lot) return;
  const g = document.createElementNS(NS, "g");
  g.innerHTML = `
    <g transform="translate(0 0)">
      <rect x="-30" y="-78" width="60" height="76" rx="4" fill="#f4f1e8" stroke="#14181c" stroke-width="2"/>
      <rect x="-30" y="-78" width="60" height="16" fill="#8a231b"/>
      <text x="0" y="-66" text-anchor="middle" font-size="11" font-weight="700" fill="#f4f1e8">TICKET</text>
      <line x1="-22" y1="-52" x2="22" y2="-52" stroke="#5c6068" stroke-width="2"/>
      <line x1="-22" y1="-42" x2="14" y2="-42" stroke="#5c6068" stroke-width="2"/>
      <line x1="-22" y1="-32" x2="18" y2="-32" stroke="#8a231b" stroke-width="3"/>
    </g>`;
  g.setAttribute("transform", `translate(${bay.x} ${bay.y - 40}) scale(0)`);
  lot.fx.appendChild(g);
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
    const lot = lots.get(ev.zone_id);
    if (!lot) return;
    const node = makeCarNode({ color: ev.color, model: ev.model, unpaid: false }, carScale(ev.model));
    lot.cars.appendChild(node);
    applyCar(node, { x: 230, y: 690, a: 0 });
    flashRed(ev.zone_id);
    node.style.transition = "opacity 0.9s ease";
    setTimeout(() => { node.style.opacity = "0"; }, 16);
    tweenCar(node, [
      { x: 230, y: 690, a: 0, o: 0 },
      { x: 230, y: 775, a: 0, o: 1 },
    ], 900, () => node.remove());
    return;
  }
  if (ev.result === "green" || ev.result === "free") {
    openGate(ev.zone_id);
    return;
  }
  if (ev.result === "caught") {
    const info = known.get(ev.plate_number);
    if (info) {
      info.node.classList.add("unpaid");
      ticketPop(ev.zone_id, info.bay);
    }
  }
}

/* ---------- the once-a-second diff ---------- */

function applyScreen(data) {
  if (lots.size === 0) buildLots(data.zones);

  const parkedByZone = new Map();
  for (const car of data.parked_cars) {
    if (!parkedByZone.has(car.zone_id)) parkedByZone.set(car.zone_id, []);
    parkedByZone.get(car.zone_id).push(car);
  }

  const want = new Map();
  for (const zone of data.zones) {
    const cars = parkedByZone.get(zone.zone_id) || [];
    const bays = bayList(zone.zone_id);
    const taken = new Set();
    const carLeft = bays.filter((b) => !b.bike && b.x < 230);
    const carRight = bays.filter((b) => !b.bike && b.x >= 230);
    const mixed = interleave(carLeft, carRight);
    const bikeOrder = bays.filter((b) => b.bike).concat(mixed);
    const carOrder = mixed.concat(bays.filter((b) => b.bike));
    const sorted = cars.slice().sort((a, b) => a.plate_number.localeCompare(b.plate_number));
    const shown = sorted.slice(0, bays.length);
    for (const car of shown) {
      const order = isBike(car.model) ? bikeOrder : carOrder;
      let bay = null;
      for (const candidate of order) {
        if (!taken.has(candidate)) { bay = candidate; break; }
      }
      taken.add(bay);
      want.set(car.plate_number, { car, zone: zone.zone_id, bay });
    }
    const lot = lots.get(zone.zone_id);
    lot.count.textContent = cars.length + " / " + zone.capacity;
    const overflow = cars.length - shown.length;
    lot.more.hidden = overflow <= 0;
    if (overflow > 0) lot.more.textContent = "+" + overflow + " more";
  }

  for (const [plate, info] of Array.from(known)) {
    const w = want.get(plate);
    if (!w || w.zone !== info.zone) {
      known.delete(plate);
      const node = info.node;
      driveOut(info, () => node.remove());
    }
  }

  for (const [plate, w] of want) {
    const existing = known.get(plate);
    if (existing) {
      existing.node.classList.toggle("unpaid", w.car.unpaid);
      const moved = existing.bay.x !== w.bay.x || existing.bay.y !== w.bay.y
        || existing.bay.a !== w.bay.a;
      if (moved) {
        moveCar(existing.node, existing.bay, w.bay);
      }
      existing.bay = w.bay;
    } else {
      const scale = carScale(w.car.model);
      const node = makeCarNode(w.car, scale);
      lots.get(w.zone).cars.appendChild(node);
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