"use strict";

/* Find a spot — visual control panel (/control).
   Polls /api/control/state every second and sends mutations to /api/control/*. */

const $ = (sel) => document.querySelector(sel);
const { esc, isBike, carSprite, bikeSprite } = window.Sprites;

const authBar = $("#auth-bar");
const tokenInput = $("#admin-token");
const zonesGrid = $("#zones-grid");
const tickerEl = $("#ctrl-ticker");
const slider = $("#fill-slider");
const sliderVal = $("#slider-val");
const optViolations = $("#opt-violations");
const resetDialog = $("#reset-dialog");
const toastEl = $("#ctrl-toast");
const toastText = $("#ctrl-toast-text");
const liveRegion = $("#ctrl-live-region");
const liveDot = $("#live-dot");

let adminToken = sessionStorage.getItem("findaspot_admin_token") || "";
let busy = false;
let toastTimer = null;
let lastStateJson = "";

if (tokenInput && adminToken) {
  tokenInput.value = adminToken;
}

/* ---------- Modern Web Guidance fallbacks ---------- */

// Fallback for <dialog closedby="any"> when unsupported (e.g. Safari)
if (resetDialog && !("closedBy" in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  resetDialog.addEventListener("pointerdown", (e) => {
    pressedOutside = outside(e, resetDialog);
  });
  resetDialog.addEventListener("pointerup", (e) => {
    if (pressedOutside && outside(e, resetDialog)) resetDialog.close();
  });
}

// Dynamic slider progress fallback when accent-color is unsupported
function syncSliderProgress() {
  sliderVal.textContent = `${slider.value}%`;
  if (!CSS.supports("accent-color", "auto")) {
    slider.style.setProperty("--progress", `${slider.value}%`);
  }
}
slider.addEventListener("input", syncSliderProgress);
syncSliderProgress();

/* ---------- notifications ---------- */

function showToast(msg, kind = "ok") {
  toastText.textContent = msg;
  toastEl.dataset.kind = kind;
  if (typeof toastEl.showPopover === "function") {
    try {
      toastEl.showPopover();
    } catch (_) {
      toastEl.classList.add("open-fallback");
    }
  } else {
    toastEl.classList.add("open-fallback");
  }
  if (typeof document.ariaNotify === "function") {
    document.ariaNotify(msg);
  } else if (liveRegion) {
    liveRegion.textContent = "";
    requestAnimationFrame(() => {
      liveRegion.textContent = msg;
    });
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (toastEl.contains(document.activeElement)) return;
    if (typeof toastEl.hidePopover === "function") {
      try { toastEl.hidePopover(); } catch (_) {}
    }
    toastEl.classList.remove("open-fallback");
  }, 3500);
}

/* ---------- API helpers ---------- */

async function apiPost(path, body = {}) {
  if (busy) return null;
  busy = true;
  document.body.classList.add("ctrl-busy");
  try {
    const headers = { "Content-Type": "application/json" };
    if (adminToken) headers["X-Admin-Token"] = adminToken;
    const res = await fetch(path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ ok: false, error: "Invalid server response" }));
    if (!res.ok || !data.ok) {
      if (res.status === 403 && authBar) {
        authBar.hidden = false;
        tokenInput.focus();
      }
      showToast(data.error || `Error (${res.status})`, "bad");
      return null;
    }
    return data;
  } catch (err) {
    showToast("Cannot reach server", "bad");
    return null;
  } finally {
    busy = false;
    document.body.classList.remove("ctrl-busy");
  }
}

/* ---------- rendering ---------- */

function renderSummary(s) {
  $("#stat-parked").textContent = s.parked;
  $("#stat-spots").textContent = s.spots;
  $("#stat-pct").textContent = `${s.percent}%`;
  const bar = $("#stat-bar");
  bar.style.width = `${s.percent}%`;
  bar.classList.toggle("full", s.percent >= 100);
  $("#stat-players").textContent = s.players;
  $("#stat-unpaid-total").textContent = `$${Math.round(s.unpaid_total)}`;
  $("#stat-unpaid-cnt").textContent = s.unpaid_count;
  $("#stat-vehicles").textContent = s.vehicles_total;
}

function baySpriteSvg(car) {
  const bike = isBike(car.model);
  const sprite = bike ? bikeSprite(car.color, "") : carSprite(car.color, "");
  const vb = bike ? "-24 -42 48 84" : "-36 -60 72 120";
  return `<svg class="bay-svg" viewBox="${vb}" aria-hidden="true">${sprite}</svg>`;
}

function renderZoneCard(z) {
  const isMoto = z.zone_id === 2;
  const unitLabel = isMoto ? "bike" : "car";
  const full = z.parked >= z.spots;

  let baysHtml = "";
  for (let i = 0; i < z.spots; i++) {
    const car = z.cars[i];
    if (car) {
      const unpaidCls = car.unpaid > 0 ? " unpaid" : "";
      const title = `${car.plate_number} · ${car.color} ${car.make} ${car.model} (${car.owner_name})${car.unpaid > 0 ? ` · Unpaid $${car.unpaid}` : ""} — click to remove`;
      baysHtml += `
        <button type="button" class="bay occupied${unpaidCls}"
                data-unpark="${esc(car.plate_number)}"
                title="${esc(title)}"
                aria-label="Remove ${esc(car.plate_number)} from ${esc(z.zone_name)}">
          ${baySpriteSvg(car)}
          <span class="bay-plate">${esc(car.plate_number)}</span>
          <span class="bay-x" aria-hidden="true">×</span>
        </button>`;
    } else {
      baysHtml += `
        <button type="button" class="bay empty"
                data-add-one="${z.zone_id}"
                title="Click to park a ${unitLabel} in ${esc(z.zone_name)}"
                aria-label="Park a ${unitLabel} in ${esc(z.zone_name)}">
          <span class="bay-plus" aria-hidden="true">+</span>
        </button>`;
    }
  }

  return `
    <article class="ctrl-card ctrl-zone">
      <div class="ctrl-zone-head">
        <div>
          <h3>${esc(z.zone_name)}</h3>
          <div class="ctrl-zone-meta">
            <span class="ctrl-zone-count ${full ? "full" : ""}">${z.parked} / ${z.spots}</span>
            <span>· ${z.percent}%</span>
            ${isMoto ? '<span class="ctrl-tag">Motorcycles only</span>' : ""}
          </div>
        </div>
        <div class="ctrl-zone-actions">
          <button type="button" class="ctrl-btn xs danger" data-clear-zone="${z.zone_id}" ${z.parked === 0 ? "disabled" : ""}>Clear</button>
          <button type="button" class="ctrl-btn xs" data-fill-zone="${z.zone_id}" data-pct="50">50%</button>
          <button type="button" class="ctrl-btn xs" data-fill-zone="${z.zone_id}" data-pct="100">100%</button>
          <button type="button" class="ctrl-btn xs primary" data-add-one="${z.zone_id}" ${full ? "disabled" : ""}>+1 ${unitLabel}</button>
          <button type="button" class="ctrl-btn xs warn" data-add-viol="${z.zone_id}" ${full ? "disabled" : ""} title="Park 1 ${unitLabel} with an unpaid violation">+1 ticket</button>
        </div>
      </div>
      <div class="ctrl-bar sm"><div class="ctrl-bar-fill ${full ? "full" : ""}" style="width:${z.percent}%"></div></div>
      <div class="bay-grid ${isMoto ? "moto" : ""}" data-zone="${z.zone_id}">
        ${baysHtml}
      </div>
    </article>`;
}

function renderTicker(rows) {
  if (!rows || rows.length === 0) {
    tickerEl.innerHTML = `<div class="tick-empty">No SQL statements yet.</div>`;
    return;
  }
  tickerEl.innerHTML = rows.map((r) => {
    const time = (r.ran_at || "").slice(11, 19);
    const dot = r.outcome === "ok" ? "ok" : "bad";
    return `<div class="tick-row">
      <span class="tick-time">${esc(time)}</span>
      <span class="tick-dot ${dot}"></span>
      <span class="tick-sql" title="${esc(r.sql)}">${esc(r.sql)}</span>
    </div>`;
  }).join("");
}

function render(state) {
  if (state.auth_required && !adminToken) {
    authBar.hidden = false;
  }
  renderSummary(state.summary);
  zonesGrid.innerHTML = state.zones.map(renderZoneCard).join("");
  renderTicker(state.ticker);
}

/* ---------- polling ---------- */

async function poll() {
  try {
    const res = await fetch("/api/control/state", { cache: "no-store" });
    if (!res.ok) throw new Error("http " + res.status);
    const data = await res.json();
    const json = JSON.stringify(data);
    liveDot.classList.remove("offline");
    liveDot.textContent = "Live";
    if (json !== lastStateJson) {
      lastStateJson = json;
      render(data);
    }
  } catch (_) {
    liveDot.classList.add("offline");
    liveDot.textContent = "Offline";
  }
}

/* ---------- event handlers ---------- */

$("#save-token").addEventListener("click", () => {
  adminToken = tokenInput.value.trim();
  sessionStorage.setItem("findaspot_admin_token", adminToken);
  authBar.hidden = true;
  showToast("Admin token saved for this session");
});

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;

  // Global Clear All
  if (btn.dataset.action === "clear-all") {
    const res = await apiPost("/api/control/clear", { zone_id: null });
    if (res) {
      showToast(`Cleared ${res.removed} vehicle${res.removed === 1 ? "" : "s"} from all lots`);
      poll();
    }
    return;
  }

  // Global Fill preset
  if (btn.dataset.fill !== undefined) {
    const pct = Number(btn.dataset.fill);
    slider.value = String(pct);
    syncSliderProgress();
    const res = await apiPost("/api/control/fill", {
      percent: pct,
      with_violations: optViolations.checked,
    });
    if (res) {
      showToast(`Set all lots to ${pct}% (+${res.added}, -${res.removed}${res.violations_added ? `, ${res.violations_added} tickets` : ""})`);
      poll();
    }
    return;
  }

  // Per-zone clear
  if (btn.dataset.clearZone !== undefined) {
    const zid = Number(btn.dataset.clearZone);
    const res = await apiPost("/api/control/clear", { zone_id: zid });
    if (res) {
      showToast(`Cleared ${res.removed} vehicle${res.removed === 1 ? "" : "s"} from zone ${zid}`);
      poll();
    }
    return;
  }

  // Per-zone fill
  if (btn.dataset.fillZone !== undefined) {
    const zid = Number(btn.dataset.fillZone);
    const pct = Number(btn.dataset.pct);
    const res = await apiPost("/api/control/fill", {
      zone_id: zid,
      percent: pct,
      with_violations: optViolations.checked,
    });
    if (res) {
      const znames = { 1: "Building 7", 2: "Motorcycle Parking", 3: "Dormitory 3" };
      showToast(`${znames[zid] || ("Zone " + zid)} set to ${pct}% (+${res.added}, -${res.removed})`);
      poll();
    }
    return;
  }

  // Add one car/bike
  if (btn.dataset.addOne !== undefined) {
    const zid = Number(btn.dataset.addOne);
    const res = await apiPost("/api/control/add_one", { zone_id: zid, with_violation: false });
    if (res) {
      showToast(`Parked ${res.plate_number} in zone ${zid}`);
      poll();
    }
    return;
  }

  // Add one with ticket
  if (btn.dataset.addViol !== undefined) {
    const zid = Number(btn.dataset.addViol);
    const res = await apiPost("/api/control/add_one", { zone_id: zid, with_violation: true });
    if (res) {
      showToast(`Parked ${res.plate_number} in zone ${zid} with an unpaid ticket`);
      poll();
    }
    return;
  }

  // Click occupied bay to unpark
  if (btn.dataset.unpark !== undefined) {
    const plate = btn.dataset.unpark;
    const res = await apiPost("/api/control/unpark", { plate_number: plate });
    if (res) {
      showToast(`Removed ${plate} from the lot`);
      poll();
    }
    return;
  }
});

$("#apply-slider").addEventListener("click", async () => {
  const pct = Number(slider.value);
  const res = await apiPost("/api/control/fill", {
    percent: pct,
    with_violations: optViolations.checked,
  });
  if (res) {
    showToast(`Set all lots to ${pct}% (+${res.added}, -${res.removed}${res.violations_added ? `, ${res.violations_added} tickets` : ""})`);
    poll();
  }
});

$("#btn-clear-fines").addEventListener("click", async () => {
  const res = await apiPost("/api/control/clear_fines", {});
  if (res) {
    showToast(`Marked ${res.paid_count} unpaid fine${res.paid_count === 1 ? "" : "s"} as paid`);
    poll();
  }
});

$("#btn-reset-db").addEventListener("click", () => {
  resetDialog.returnValue = "";
  resetDialog.showModal();
});

resetDialog.addEventListener("close", async () => {
  const choice = resetDialog.returnValue;
  resetDialog.returnValue = "";
  if (choice !== "confirm") return;
  const res = await apiPost("/api/control/reset", {});
  if (res) {
    showToast(`Database reset (${res.total} initial rows restored)`);
    lastStateJson = "";
    poll();
  }
});

poll();
setInterval(poll, 1000);
