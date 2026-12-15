"use strict";

/* Find a spot, projector screen. Polls /api/screen once a second. */

const $ = (sel) => document.querySelector(sel);
const stage = $("#stage");

let qrDrawn = false;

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

function fit() {
  const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  stage.style.transform = "translate(-50%, -50%) scale(" + scale + ")";
}

window.addEventListener("resize", fit);
fit();

function renderZones(zones) {
  const box = $("#zones");
  box.textContent = "";
  for (const z of zones) {
    const card = el("div", "zone-card");
    const head = el("div", "zone-head");
    head.appendChild(el("span", "zone-name", z.zone_name));
    head.appendChild(el("span", "zone-count", z.cars.length + " / " + z.capacity));
    card.appendChild(head);
    const plates = el("div", "zone-plates");
    if (z.cars.length === 0) {
      plates.appendChild(el("span", "empty", "empty"));
    } else {
      for (const plate of z.cars) plates.appendChild(el("span", "plate-chip", plate));
    }
    card.appendChild(plates);
    box.appendChild(card);
  }
}

function renderBars(rows) {
  const box = $("#bars");
  box.textContent = "";
  let max = 1;
  for (const row of rows) max = Math.max(max, row.violation_count);
  if (rows.length === 0) {
    box.appendChild(el("p", null, "No violations yet."));
    return;
  }
  for (const row of rows) {
    const line = el("div", "bar-row");
    line.appendChild(el("span", "bar-name", row.zone_name));
    const track = el("div", "bar-track");
    const fill = el("div", "bar-fill");
    fill.style.width = (row.violation_count / max * 100) + "%";
    track.appendChild(fill);
    line.appendChild(track);
    line.appendChild(el("span", "bar-count", String(row.violation_count)));
    box.appendChild(line);
  }
}

function renderWanted(rows) {
  const box = $("#wanted");
  box.textContent = "";
  if (rows.length === 0) {
    box.appendChild(el("li", "empty-item", "Nobody. Clean records!"));
    return;
  }
  rows.forEach((owner, index) => {
    const li = el("li");
    li.appendChild(el("span", "rank", String(index + 1)));
    li.appendChild(el("span", "wname", owner.first_name + " " + owner.last_name));
    li.appendChild(el("span", "wamount", money(owner.total_unpaid)));
    box.appendChild(li);
  });
}

function renderTicker(rows) {
  const box = $("#ticker");
  box.textContent = "";
  if (rows.length === 0) {
    box.appendChild(el("p", null, "Waiting for the first move…"));
    return;
  }
  for (const item of rows) {
    const line = el("div", "tick-row");
    line.appendChild(el("span", "tick-time", item.ran_at.slice(11, 19)));
    line.appendChild(el("span", "tick-dot " + (item.outcome === "ok" ? "ok" : "bad")));
    const sql = el("span", "tick-sql", item.sql);
    sql.title = item.sql;
    line.appendChild(sql);
    box.appendChild(line);
  }
}

function renderQr(url) {
  if (qrDrawn || !url || typeof QRCode === "undefined") return;
  qrDrawn = true;
  new QRCode($("#qr"), {
    text: url,
    width: 152,
    height: 152,
    correctLevel: QRCode.CorrectLevel.M,
  });
}

function render(data) {
  renderZones(data.zones);
  renderBars(data.violations_by_zone);
  renderWanted(data.most_wanted);
  renderTicker(data.ticker);
  $("#players").textContent = data.players + (data.players === 1 ? " player" : " players");
  renderQr(data.play_url);
}

async function tick() {
  try {
    const res = await fetch("/api/screen", { cache: "no-store" });
    render(await res.json());
  } catch (e) {
    /* keep the last frame, try again */
  }
  setTimeout(tick, 1000);
}

tick();