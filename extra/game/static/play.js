"use strict";

/* Find a spot, phone screen. Your car stands at the gate; the database and a
   guard decide. Talks to /api/me and the action endpoints. */

const $ = (sel) => document.querySelector(sel);
const viewEl = $("#view");
const sqlEl = $("#sql");
const toastEl = $("#toast");
const titleEl = $("#title");
const sceneEl = $("#scene");
const sceneCarG = $("#scene-car");
const sceneNote = $("#scene-note");
const signEl = $("#sign");
const ticketEl = $("#ticket");
const ticketRows = $("#ticket-rows");

const { isBike, carSprite, bikeSprite } = window.Sprites;
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* where the car stands in the scene */
const STAND_Y = 205;
const STOP_Y = 190;
const IN_X = 280;
const IN_Y = 62;
const CAR_X = 177;

let S = null;            // last state from /api/me
let SC = null;           // last state from /api/screen, for the mini map
let screen = "home";     // home | lot | register | car
let lastResult = null;   // last park result, for the sign and the ticket
let reg = { make: null, model: null, color: null, owner_id: null };
let buyPanel = false;
let armed = false;       // hidden rollback demo: the next purchase fails on purpose
let busy = false;
let animating = 0;
let sceneX = CAR_X;
let sceneY = STAND_Y;
let sceneCarKey = "";
let taps = 0;
let tapTimer = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function money(n) {
  const v = Math.round(n * 100) / 100;
  return "$" + (Number.isInteger(v) ? v.toLocaleString("en-US") : v.toFixed(2));
}

function shortTime(iso) {
  return typeof iso === "string" && iso.length >= 16 ? iso.slice(11, 16) : "";
}

function button(label, sub, onclick) {
  const b = el("button", "btn");
  b.appendChild(el("span", null, label));
  if (sub) b.appendChild(el("span", "sub", sub));
  b.disabled = busy;
  b.addEventListener("click", () => { if (!busy) onclick(); });
  return b;
}

async function api(path, body) {
  const opts = body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    : { cache: "no-store" };
  let res;
  try {
    res = await fetch(path, opts);
  } catch (e) {
    return { status: 0, data: { ok: false, error: "No connection. Is the server running?" } };
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty body */ }
  return { status: res.status, data };
}

let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
}

function showSql(list) {
  sqlEl.textContent = list && list.length ? list.join("\n\n") : "Nothing yet.";
}

/* ---------- the scene at the gate ---------- */

function sceneScale() {
  return isBike(S.car.model) ? 0.8 : 0.55;
}

function applySceneCar() {
  sceneCarG.setAttribute("transform",
    "translate(" + sceneX + " " + sceneY + ") scale(" + sceneScale() + ")");
}

function syncSceneCar() {
  if (!S || !S.car) {
    sceneEl.hidden = true;
    sceneCarKey = "";
    return;
  }
  sceneEl.hidden = false;
  const key = S.car.plate_number + S.car.color + S.car.model;
  if (key !== sceneCarKey) {
    sceneCarKey = key;
    sceneCarG.innerHTML = isBike(S.car.model)
      ? bikeSprite(S.car.color, S.car.plate_number)
      : carSprite(S.car.color, S.car.plate_number);
  }
  sceneCarG.classList.toggle("unpaid", S.car.unpaid > 0);
  if (!animating) {
    sceneX = S.parked ? IN_X : CAR_X;
    sceneY = S.parked ? IN_Y : STAND_Y;
    applySceneCar();
  }
}

function tweenScene(frames, dur) {
  return new Promise((resolve) => {
    if (REDUCED || dur <= 0) {
      const last = frames[frames.length - 1];
      sceneX = last.x;
      sceneY = last.y;
      applySceneCar();
      resolve();
      return;
    }
    const start = performance.now();
    animating++;
    // timers, not requestAnimationFrame: the headless screenshots depend on it
    function step() {
      const t = Math.min(1, (performance.now() - start) / dur);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      let i = 0;
      while (i < frames.length - 2 && e > frames[i + 1].o) i++;
      const f0 = frames[i];
      const f1 = frames[i + 1];
      const span = f1.o - f0.o || 1;
      const k = Math.min(1, Math.max(0, (e - f0.o) / span));
      sceneX = f0.x + (f1.x - f0.x) * k;
      sceneY = f0.y + (f1.y - f0.y) * k;
      applySceneCar();
      if (t < 1) setTimeout(step, 16);
      else { animating--; resolve(); }
    }
    setTimeout(step, 16);
  });
}

function openGate() {
  sceneEl.classList.add("open");
  clearTimeout(openGate.timer);
  openGate.timer = setTimeout(() => sceneEl.classList.remove("open"), 3000);
}

function flashScene() {
  if (REDUCED) return;
  sceneEl.classList.remove("flash-red");
  void sceneEl.offsetWidth;
  sceneEl.classList.add("flash-red");
}

function note(text, kind) {
  sceneNote.hidden = !text;
  sceneNote.className = "scene-note" + (kind ? " " + kind : "");
  sceneNote.textContent = text || "";
}

function showSign(reason) {
  const words = reason.split(" ");
  let line1 = reason;
  let line2 = "";
  if (reason.length > 16) {
    let cut = 1;
    let best = Infinity;
    for (let i = 1; i < words.length; i++) {
      const head = words.slice(0, i).join(" ").length;
      const d = Math.abs(head - reason.length / 2);
      if (d < best) { best = d; cut = i; }
    }
    line1 = words.slice(0, cut).join(" ");
    line2 = words.slice(cut).join(" ");
  }
  $("#sign-1").textContent = line1;
  $("#sign-2").textContent = line2;
  signEl.style.display = "";
}

function hideSign() {
  signEl.style.display = "none";
}

function fillTicket(t) {
  ticketRows.textContent = "";
  const add = (k, v, cls) => {
    const row = el("div", "row");
    row.appendChild(el("span", "k", k));
    row.appendChild(el("span", cls || null, v));
    ticketRows.appendChild(row);
  };
  add("Car", t.plate_number);
  add("Zone", t.zone_name);
  add("Reason", t.reason);
  add("Date", t.date);
  add("Fine", money(t.fine_amount), "fine");
  ticketEl.classList.remove("paid");
}

/* ---------- what happens in the scene after an action ---------- */

async function choreograph(r) {
  const toGate = [
    { x: CAR_X, y: STAND_Y, o: 0 },
    { x: CAR_X, y: 140, o: 0.5 },
    { x: IN_X, y: IN_Y, o: 1 },
  ];
  if (r.result === "green") {
    openGate();
    note("Gate open. Parked in " + r.zone_name + ".", "good");
    await tweenScene(toGate, 900);
  } else if (r.result === "red") {
    await tweenScene([
      { x: CAR_X, y: STAND_Y, o: 0 },
      { x: CAR_X, y: STOP_Y, o: 1 },
    ], 450);
    showSign(r.reason);
    flashScene();
    note("The barrier stays down: " + r.reason + ".", "bad");
    await tweenScene([
      { x: CAR_X, y: STOP_Y, o: 0 },
      { x: CAR_X, y: STAND_Y, o: 1 },
    ], 450);
  } else if (r.result === "caught") {
    hideSign();
    note("The guard is looking…", "wait");
    await sleep(900);
    fillTicket(r.ticket);
    ticketEl.classList.add("up");
    note("The guard caught you.", "bad");
    await tweenScene(toGate, 700);
  } else if (r.result === "free") {
    hideSign();
    note("The guard is looking…", "wait");
    await sleep(900);
    openGate();
    await tweenScene(toGate, 900);
    note("Not caught. This time.", "good");
  } else if (r.result === "full") {
    showSign("Lot full");
    note("Lot full. Try another zone.", "bad");
  }
}

async function refresh() {
  const [meRes, screenRes] = await Promise.all([api("/api/me"), api("/api/screen")]);
  if (screenRes.data && !screenRes.data.error) SC = screenRes.data;
  const { status, data } = meRes;
  if (status < 200 || status >= 300 || !data || data.error || !data.catalog) {
    if (status === 503) setTimeout(refresh, 1500);
    else toast((data && data.error) || "Could not load state. Refreshing…");
    return;
  }
  S = data;
  if (S.car && screen !== "car") screen = "car";
  if (!S.car && screen === "car") { screen = "home"; lastResult = null; }
  syncSceneCar();
  render();
}

async function doAction(path, body) {
  if (busy) return;
  busy = true;
  const { status, data } = await api(path, body);
  busy = false;
  window.__lastAction = { status, data };  // debug hook for shots.py
  if (data.sql) showSql(data.sql);
  if (path === "/api/buy") armed = false;
  if (!data.ok) {
    if (data.error) toast(data.error);
    if (status === 503) setTimeout(refresh, 1500);
    else render();
    return;
  }
  if (path === "/api/take" || path === "/api/register") {
    screen = "car";
    lastResult = null;
    buyPanel = false;
    reg = { make: null, model: null, color: null, owner_id: null };
    hideSign();
    note("");
    ticketEl.classList.remove("up", "paid");
    toast(data.plate_number + " is yours.");
  } else if (path === "/api/pay") {
    toast("Paid " + data.paid_count + (data.paid_count === 1 ? " fine." : " fines."));
    if (ticketEl.classList.contains("up")) {
      ticketEl.classList.add("paid");
      note("Fines paid. The stamp says so.", "good");
    }
  } else if (path === "/api/leave") {
    toast("You left the zone.");
    lastResult = null;
    hideSign();
    ticketEl.classList.remove("up", "paid");
  } else if (path === "/api/logout") {
    screen = "home";
    lastResult = null;
    buyPanel = false;
    reg = { make: null, model: null, color: null, owner_id: null };
    hideSign();
    note("");
    ticketEl.classList.remove("up", "paid");
    toast("Signed out. Pick or register another car.");
  } else if (path === "/api/buy") {
    toast("Permit for " + data.permit.zone_name + " is active until " + data.permit.end + ".");
    lastResult = null;
    hideSign();
  } else {
    lastResult = data.result === "full" ? null : data;
    await choreograph(data);
  }
  await refresh();
}

/* ---------- views ---------- */

function render() {
  viewEl.textContent = "";
  if (!S) {
    viewEl.appendChild(el("p", null, "Connecting…"));
    return;
  }
  if (!S.car) {
    if (screen === "lot") renderLot();
    else if (screen === "register") renderRegister();
    else renderHome();
  } else {
    renderCar();
  }
}

function renderHome() {
  viewEl.appendChild(el("h2", "section", "Get a car"));
  viewEl.appendChild(button("Take a car from the lot", "One of the cars already here", () => {
    screen = "lot"; render();
  }));
  viewEl.appendChild(button("Register a new car", "Pick make, model, color and owner", () => {
    screen = "register"; render();
  }));
}

function renderLot() {
  const back = el("button", "btn ghost small", "← Back");
  back.disabled = busy;
  back.addEventListener("click", () => { screen = "home"; render(); });
  viewEl.appendChild(back);
  viewEl.appendChild(el("h2", "section", "Cars in the lot"));
  if (S.available.length === 0) {
    viewEl.appendChild(el("p", null, "The lot is empty. Register a new car instead."));
    return;
  }
  for (const car of S.available) {
    const b = el("button", "btn");
    b.disabled = busy;
    const wrap = el("span", "car-pick");
    wrap.appendChild(el("span", "plate-chip", car.plate_number));
    wrap.appendChild(el("span", "who", car.make + " " + car.model));
    b.appendChild(wrap);
    b.addEventListener("click", () => { if (!busy) doAction("/api/take", { plate_number: car.plate_number }); });
    viewEl.appendChild(b);
  }
}

function renderRegister() {
  const back = el("button", "btn ghost small", "← Back");
  back.disabled = busy;
  back.addEventListener("click", () => { screen = "home"; render(); });
  viewEl.appendChild(back);

  const chipGroup = (label, values, key) => {
    const field = el("div", "field");
    field.appendChild(el("label", null, label));
    const chips = el("div", "chips");
    for (const value of values) {
      const chip = el("button", "chip" + (reg[key] === value ? " sel" : ""), value);
      chip.disabled = busy;
      chip.addEventListener("click", () => { reg[key] = value; render(); });
      chips.appendChild(chip);
    }
    field.appendChild(chips);
    viewEl.appendChild(field);
  };

  chipGroup("Make", S.catalog.makes, "make");
  chipGroup("Model", S.catalog.models, "model");
  chipGroup("Color", S.catalog.colors, "color");

  const field = el("div", "field");
  field.appendChild(el("label", null, "Owner"));
  const select = el("select");
  select.disabled = busy;
  const none = el("option", null, "Pick an owner");
  none.value = "";
  select.appendChild(none);
  for (const owner of S.owners) {
    const option = el("option", null, owner.name);
    option.value = String(owner.owner_id);
    if (reg.owner_id === owner.owner_id) option.selected = true;
    select.appendChild(option);
  }
  select.addEventListener("change", () => {
    reg.owner_id = select.value ? parseInt(select.value, 10) : null;
    render();
  });
  field.appendChild(select);
  viewEl.appendChild(field);

  const ready = reg.make && reg.model && reg.color && reg.owner_id;
  const go = button("Register my car", ready ? null : "Pick make, model, color and owner first", () => {
    doAction("/api/register", { make: reg.make, model: reg.model, color: reg.color, owner_id: reg.owner_id });
  });
  go.disabled = busy || !ready;
  viewEl.appendChild(go);
}

function renderCar() {
  const car = S.car;
  const card = el("div", "card");
  const lines = el("div", "car-lines");
  const addRow = (k, v, cls) => {
    const row = el("div", "row");
    row.appendChild(el("span", "k", k));
    row.appendChild(el("span", cls || null, v));
    lines.appendChild(row);
  };
  addRow("Car", car.make + " " + car.model + (car.color ? " · " + car.color : ""));
  addRow("Owner", car.owner_name);
  addRow("Unpaid fines", car.unpaid > 0 ? money(car.unpaid) : "none", car.unpaid > 0 ? "unpaid" : "paid");
  card.appendChild(lines);
  if (S.parked) {
    card.appendChild(el("div", "status-line parked",
      "Parked in " + S.parked.zone_name + " since " + shortTime(S.parked.since)));
  } else {
    card.appendChild(el("div", "status-line moving", "Standing at the gate."));
  }
  viewEl.appendChild(card);

  if (!S.parked && !lastResult) {
    viewEl.appendChild(el("h2", "section", "Park"));
    for (const z of S.zones) {
      viewEl.appendChild(button("Park in " + z.zone_name, "Monthly fee " + money(z.monthly_fee), () => {
        doAction("/api/park", { zone_id: z.zone_id });
      }));
    }
  }

  if (buyPanel && !S.parked) {
    viewEl.appendChild(el("h2", "section", "Buy a permit for"));
    for (const z of S.zones) {
      viewEl.appendChild(button(z.zone_name, money(z.monthly_fee) + " per month", () => {
        doAction("/api/buy", { zone_id: z.zone_id, force_fail: armed });
      }));
    }
    const stop = el("button", "btn ghost small", "Hide");
    stop.disabled = busy;
    stop.addEventListener("click", () => { buyPanel = false; render(); });
    viewEl.appendChild(stop);
  }

  viewEl.appendChild(el("h2", "section", "The lots"));
  renderLots();

  viewEl.appendChild(el("h2", "section", "Other moves"));
  if (!buyPanel) {
    viewEl.appendChild(button("Buy a permit", "For a zone of your choice", () => {
      buyPanel = true; lastResult = null; render();
    }));
  }
  const pay = button("Pay my fines", car.unpaid > 0 ? money(car.unpaid) + " unpaid" : "Nothing unpaid", () => {
    doAction("/api/pay", {});
  });
  pay.disabled = busy || car.unpaid <= 0;
  viewEl.appendChild(pay);
  if (S.parked) {
    viewEl.appendChild(button("Leave", "Take your car out of the zone", () => {
      doAction("/api/leave", {});
    }));
  }
  if (lastResult && !S.parked) {
    const again = el("button", "btn ghost small", "Pick another zone");
    again.disabled = busy;
    again.addEventListener("click", () => {
      lastResult = null;
      hideSign();
      note("");
      render();
    });
    viewEl.appendChild(again);
  }
  const logout = button("Sign out / Switch car", "Keep this car as is and pick or register another", () => {
    doAction("/api/logout", {});
  });
  logout.classList.add("ghost");
  viewEl.appendChild(logout);
}

function shortZone(name) {
  return name.split(" ").slice(0, 2).join(" ");
}

/* the mini map: three lots as strips of bays, so you see where to park */
function renderLots() {
  if (!SC || !SC.zones) return;
  for (const zone of SC.zones) {
    const parked = zone.cars.length;
    const spots = zone.spots || 20;
    const mine = S.parked && S.parked.zone_id === zone.zone_id;
    const row = el("div", "lot-row" + (mine ? " mine" : ""));
    const line = el("div", "lot-line");
    line.appendChild(el("span", "lot-name", shortZone(zone.zone_name)));
    line.appendChild(el("span", "lot-free" + (parked >= spots ? " full" : ""),
      parked >= spots ? "FULL" : (spots - parked) + " free"));
    row.appendChild(line);
    const ticks = el("div", "lot-ticks");
    const filled = Math.min(parked, spots);
    for (let i = 0; i < spots; i++) {
      ticks.appendChild(el("span", "tick" + (i < filled ? " filled" : "")));
    }
    row.appendChild(ticks);
    if (mine) row.appendChild(el("div", "lot-mine", "your car is here"));
    viewEl.appendChild(row);
  }
}

/* ---------- hidden rollback demo: tap the title five times ---------- */

function updateBadge() {
  let badge = document.getElementById("armed-badge");
  if (armed && !badge) {
    badge = el("span", "badge", "rollback demo");
    badge.id = "armed-badge";
    titleEl.appendChild(badge);
  } else if (!armed && badge) {
    badge.remove();
  }
}

titleEl.addEventListener("click", () => {
  taps += 1;
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => { taps = 0; }, 3000);
  if (taps >= 5) {
    taps = 0;
    armed = !armed;
    toast(armed
      ? "Rollback demo is armed: the next permit purchase will fail on purpose."
      : "Rollback demo is off.");
    updateBadge();
  }
});

refresh();