"use strict";

/* Find a spot, phone screen. Talks to /api/me and the action endpoints. */

const $ = (sel) => document.querySelector(sel);
const viewEl = $("#view");
const bannerEl = $("#banner");
const sqlEl = $("#sql");
const toastEl = $("#toast");
const titleEl = $("#title");

let S = null;            // last state from /api/me
let screen = "home";     // home | lot | register | car
let lastResult = null;   // last park result, for the gate and the ticket
let reg = { make: null, model: null, color: null, owner_id: null };
let buyPanel = false;
let armed = false;       // hidden rollback demo: the next purchase fails on purpose
let busy = false;
let taps = 0;
let tapTimer = null;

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

async function refresh() {
  const { status, data } = await api("/api/me");
  if (data.error) {
    if (status === 503) setTimeout(refresh, 1500);
    else toast(data.error);
    return;
  }
  S = data;
  if (S.car && screen !== "car") screen = "car";
  if (!S.car && screen === "car") { screen = "home"; lastResult = null; }
  render();
}

async function doAction(path, body) {
  if (busy) return;
  busy = true;
  const { status, data } = await api(path, body);
  busy = false;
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
    toast(data.plate_number + " is yours.");
  } else if (path === "/api/pay") {
    toast("Paid " + data.paid_count + (data.paid_count === 1 ? " fine." : " fines."));
  } else if (path === "/api/leave") {
    toast("You left the zone.");
    lastResult = null;
  } else if (path === "/api/buy") {
    toast("Permit for " + data.permit.zone_name + " is active until " + data.permit.end + ".");
    lastResult = null;
  } else {
    lastResult = data; // park: green, red, caught or free
  }
  await refresh();
}

/* ---------- banner: gate, reason, ticket ---------- */

function renderBanner() {
  if (!lastResult) return;
  const r = lastResult;

  if (r.result === "green" || r.result === "free") {
    const gate = el("div", "gate green");
    gate.innerHTML = '<div class="bar l"></div><div class="bar r"></div>' +
      '<div class="gate-label">Gate open</div>';
    bannerEl.appendChild(gate);
    requestAnimationFrame(() => requestAnimationFrame(() => gate.classList.add("open")));
    if (r.result === "free") {
      bannerEl.appendChild(el("p", "gate-reason",
        "You are parked. The guard did not see you. This time."));
    }
    return;
  }

  if (r.result === "red") {
    const gate = el("div", "gate red");
    gate.innerHTML = '<div class="bar l"></div><div class="bar r"></div>' +
      '<div class="gate-label">Gate closed</div>';
    bannerEl.appendChild(gate);
    const why = el("p", "gate-reason");
    why.appendChild(document.createTextNode("The database says: "));
    why.appendChild(el("b", null, r.reason));
    bannerEl.appendChild(why);
    const row = el("div", "btn-row");
    const parkAnyway = el("button", "btn", "Park anyway");
    parkAnyway.disabled = busy;
    parkAnyway.addEventListener("click", () => {
      if (!busy) doAction("/api/park", { zone_id: r.zone_id, anyway: true });
    });
    const buy = el("button", "btn primary", "Buy a permit");
    buy.appendChild(el("span", "sub", r.zone_name + " · " + money(r.monthly_fee)));
    buy.disabled = busy;
    buy.addEventListener("click", () => {
      if (!busy) doAction("/api/buy", { zone_id: r.zone_id, force_fail: armed });
    });
    row.appendChild(parkAnyway);
    row.appendChild(buy);
    bannerEl.appendChild(row);
    const other = el("button", "btn ghost small", "Pick another zone");
    other.disabled = busy;
    other.addEventListener("click", () => { lastResult = null; render(); });
    bannerEl.appendChild(other);
    return;
  }

  if (r.result === "caught") {
    const t = r.ticket;
    const ticket = el("div", "ticket");
    ticket.appendChild(el("h3", null, "TICKET #" + t.violation_id));
    const rows = el("div", "rows");
    const add = (k, v, cls) => {
      const row = el("div", "row");
      row.appendChild(el("span", "k", k));
      row.appendChild(el("span", cls || null, v));
      rows.appendChild(row);
    };
    add("Car", t.plate_number);
    add("Zone", t.zone_name);
    add("Reason", t.reason);
    add("Date", t.date);
    const fineRow = el("div", "row");
    fineRow.appendChild(el("span", "k", "Fine"));
    fineRow.appendChild(el("span", "fine", money(t.fine_amount)));
    rows.appendChild(fineRow);
    ticket.appendChild(rows);
    bannerEl.appendChild(ticket);
    const back = el("button", "btn ghost small", "Back to my car");
    back.disabled = busy;
    back.addEventListener("click", () => { lastResult = null; render(); });
    bannerEl.appendChild(back);
  }
}

/* ---------- views ---------- */

function render() {
  viewEl.textContent = "";
  bannerEl.textContent = "";
  bannerEl.className = "";
  if (!S) {
    viewEl.appendChild(el("p", null, "Connecting…"));
    return;
  }
  renderBanner();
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
  select.addEventListener("change", () => { reg.owner_id = select.value ? parseInt(select.value, 10) : null; });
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
  card.appendChild(el("div", "plate-big", car.plate_number));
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
    card.appendChild(el("div", "status-line moving", "Not parked yet."));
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