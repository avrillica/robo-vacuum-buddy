/*! Robo Vacuum Buddy - a control card for Roborock vacuums in Home Assistant.
 *  Unofficial; not affiliated with Roborock. MIT License. */
const RVB_VERSION = "0.3.0";

const LABELS = {
  vacuum: "Vacuum", vac_and_mop: "Vac & mop", mop: "Mop", smart_mode: "Smart",
  quiet: "Quiet", balanced: "Balanced", turbo: "Turbo", max: "Max", max_plus: "Max+",
  low: "Low", medium: "Medium", high: "High",
  standard: "Standard", deep: "Deep", deep_plus: "Deep+", fast: "Fast",
  smart: "Smart", light: "Light",
};
const PARTS = [
  { key: "main_brush", name: "Main brush", icon: "mdi:brush" },
  { key: "side_brush", name: "Side brush", icon: "mdi:fan" },
  { key: "filter", name: "Filter", icon: "mdi:air-filter", reset: ["air_filter", "filter"] },
  { key: "sensor", name: "Sensors", icon: "mdi:eye-outline" },
  { key: "strainer", name: "Dock strainer", icon: "mdi:filter-outline" },
];
const TABS = [
  { id: "clean", name: "Clean", icon: "mdi:broom" },
  { id: "dock", name: "Dock", icon: "mdi:home-import-outline" },
  { id: "care", name: "Care", icon: "mdi:wrench-outline" },
  { id: "report", name: "Report", icon: "mdi:chart-box-outline" },
];
const HIDDEN_OPTIONS = ["custom", "custom_water_flow", "off", "unknown"];
const BUSY = ["cleaning", "paused", "returning"];

const label = (v) => LABELS[v] || String(v).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Find the robot's related entities by device + translation key, so it works whatever they are named. */
export function findEntities(hass, vacuumId) {
  const reg = hass.entities || {};
  const device = reg[vacuumId]?.device_id;
  const devices = hass.devices || {};
  const family = new Set([device, ...Object.values(devices).filter((d) => device && d.via_device_id === device).map((d) => d.id)]);
  const mine = Object.values(reg).filter((e) => device && family.has(e.device_id) && !e.hidden);
  const byKey = (domain, key) => mine.find((e) => e.entity_id.startsWith(domain + ".") && e.translation_key === key)?.entity_id;
  const bySuffix = (domain, suffix) => mine.find((e) => e.entity_id.startsWith(domain + ".") && e.entity_id.endsWith(suffix))?.entity_id;
  const notTotal = (domain, suffix) => mine.find((e) => e.entity_id.startsWith(domain + ".") && e.entity_id.endsWith(suffix) && !e.entity_id.endsWith("_total" + suffix))?.entity_id;
  const battery = mine.find((e) => e.entity_id.startsWith("sensor.") && hass.states[e.entity_id]?.attributes?.device_class === "battery")?.entity_id;
  return {
    mode: byKey("select", "cleaning_mode") || bySuffix("select", "_cleaning_mode"),
    water: byKey("select", "mop_intensity") || bySuffix("select", "_mop_intensity"),
    route: byKey("select", "mop_mode") || bySuffix("select", "_mop_mode"),
    map: byKey("select", "selected_map") || bySuffix("select", "_selected_map"),
    status: byKey("sensor", "status") || bySuffix("sensor", "_status"),
    room: byKey("sensor", "current_room") || bySuffix("sensor", "_current_room"),
    progress: byKey("sensor", "clean_percent") || bySuffix("sensor", "_cleaning_progress"),
    error: byKey("sensor", "vacuum_error") || bySuffix("sensor", "_vacuum_error"),
    battery: battery || bySuffix("sensor", "_battery"),
    image: mine.find((e) => e.entity_id.startsWith("image."))?.entity_id,
    emptyMode: byKey("select", "dock_empty_mode") || bySuffix("select", "_empty_mode"),
    dockError: byKey("sensor", "dock_error") || bySuffix("sensor", "_dock_error"),
    resolve: bySuffix("button", "_resolve_dock_error"),
    drying: bySuffix("sensor", "_mop_drying_remaining_time"),
    count: byKey("sensor", "total_cleaning_count") || bySuffix("sensor", "_total_cleaning_count"),
    totalTime: byKey("sensor", "total_cleaning_time") || bySuffix("sensor", "_total_cleaning_time"),
    totalArea: byKey("sensor", "total_cleaning_area") || bySuffix("sensor", "_total_cleaning_area"),
    lastTime: byKey("sensor", "cleaning_time") || notTotal("sensor", "_cleaning_time"),
    lastArea: byKey("sensor", "cleaning_area") || notTotal("sensor", "_cleaning_area"),
    lastBegin: byKey("sensor", "last_clean_begin") || bySuffix("sensor", "_last_clean_begin"),
    switches: mine.filter((e) => e.entity_id.startsWith("switch.")).map((e) => e.entity_id),
    problems: mine.filter((e) => e.entity_id.startsWith("binary_sensor.") && hass.states[e.entity_id]?.attributes?.device_class === "problem").map((e) => e.entity_id),
    parts: PARTS.map((p) => ({
      ...p,
      sensor: byKey("sensor", p.key + "_time_left") || bySuffix("sensor", "_" + p.key + "_time_left"),
      button: (p.reset || [p.key]).map((k) => byKey("button", "reset_" + k + "_consumable") || bySuffix("button", "_reset_" + k + "_consumable")).find(Boolean),
    })).filter((p) => p.sensor),
  };
}

/** Turn a "time left" sensor into hours (negative = overdue). */
export function hoursLeft(stateObj) {
  const v = parseFloat(stateObj?.state);
  if (isNaN(v)) return undefined;
  const u = stateObj.attributes?.unit_of_measurement;
  return u === "min" ? v / 60 : u === "s" ? v / 3600 : u === "d" ? v * 24 : v;
}

/** Pick the rooms of the active map from a roborock.get_maps response. */
export function roomsFromMaps(maps, selectedMapName) {
  if (!Array.isArray(maps) || !maps.length) return [];
  const map = maps.find((m) => m.name && m.name === selectedMapName) || maps[0];
  return Object.entries(map.rooms || {}).map(([id, name]) => ({ id: Number(id), name }));
}

class RoboVacuumBuddyCard extends HTMLElement {
  static getConfigElement() { return document.createElement("robo-vacuum-buddy-card-editor"); }

  static getStubConfig(hass) {
    const vac = Object.values(hass.entities || {}).find((e) => e.platform === "roborock" && e.entity_id.startsWith("vacuum."));
    return { entity: vac?.entity_id || "" };
  }

  setConfig(config) {
    if (!config || !config.entity) throw new Error("Pick your Roborock vacuum in the card settings.");
    this._config = { passes: true, show_dock: true, show_care: true, show_report: true, ...config };
    this._tab = this._tab || "clean";
    this._armed = null;
    this._selected = new Set();
    this._passes = 1;
    this._rooms = null;
    this._roomsError = null;
    this._pending = {};
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._sig = "";
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    if (!this._ents) this._ents = findEntities(hass, this._config.entity);
    if (this._rooms === null && !this._loadingRooms) this._loadRooms();
    const e = this._ents;
    const ids = [this._config.entity, ...Object.values(e).filter((v) => typeof v === "string"), ...e.switches, ...e.problems,
      ...e.parts.flatMap((p) => [p.sensor, p.button])].filter(Boolean);
    const sig = ids.map((id) => {
      const s = hass.states[id];
      return s ? s.state + "|" + (s.attributes.fan_speed || "") : "";
    }).join(",");
    if (sig !== this._sig) { this._sig = sig; this._render(); }
  }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  async _loadRooms() {
    this._loadingRooms = true;
    try {
      const res = await this._hass.callWS({
        type: "call_service", domain: "roborock", service: "get_maps",
        target: { entity_id: this._config.entity }, return_response: true,
      });
      const maps = res?.response?.[this._config.entity]?.maps;
      const mapName = this._ents.map ? this._hass.states[this._ents.map]?.state : undefined;
      this._rooms = roomsFromMaps(maps, mapName);
      this._roomsError = this._rooms.length ? null : "No rooms found. Map your home in the Roborock app first.";
    } catch (err) {
      this._rooms = [];
      this._roomsError = "Couldn't read the rooms from the robot: " + (err?.message || err);
    }
    this._loadingRooms = false;
    this._render();
  }

  _call(domain, service, data, target) {
    return this._hass.callService(domain, service, data, target);
  }

  _options(entityId) {
    const s = entityId && this._hass.states[entityId];
    return s ? (s.attributes.options || []).filter((o) => !HIDDEN_OPTIONS.includes(o)) : [];
  }

  _chips(group, options, current, extra = "") {
    const p = this._pending[group];
    if (p !== undefined) { if (String(p) === String(current)) delete this._pending[group]; else current = p; }
    return `<div class="chips" data-group="${group}" ${extra}>${options.map((o) =>
      `<button class="chip ${String(o) === String(current) ? "on" : ""}" data-value="${esc(o)}">${esc(label(o))}</button>`).join("")}</div>`;
  }

  _render() {
    if (!this.shadowRoot || !this._hass) return;
    const h = this._hass, e = this._ents || {}, vac = h.states[this._config.entity];
    if (!vac) {
      this.shadowRoot.innerHTML = `<ha-card><div class="pad warn">Vacuum ${esc(this._config.entity)} not found.</div></ha-card>`;
      return;
    }
    const st = (id) => (id && h.states[id] ? h.states[id].state : undefined);
    const mode = this._pending.mode ?? st(e.mode);
    const err = st(e.error);
    const busy = BUSY.includes(vac.state);
    const fanSpeeds = (vac.attributes.fan_speed_list || []).filter((o) => !HIDDEN_OPTIONS.includes(o));
    const title = this._config.title || vac.attributes.friendly_name || "Vacuum";
    const status = label(st(e.status) || vac.state);

    let rooms;
    if (this._rooms === null) rooms = `<div class="muted">Reading rooms from the robot…</div>`;
    else if (this._roomsError) rooms = `<div class="warn">${esc(this._roomsError)}</div>`;
    else rooms = `<div class="rooms">${this._rooms.map((r) =>
      `<button class="room ${this._selected.has(r.id) ? "on" : ""}" data-room="${r.id}"><ha-icon icon="mdi:${this._selected.has(r.id) ? "checkbox-marked-circle" : "checkbox-blank-circle-outline"}"></ha-icon><span>${esc(r.name)}</span></button>`).join("")}</div>`;

    const n = this._selected.size;
    const cleanTab = `
        <div class="sec">Rooms</div>
        ${rooms}
        <div class="sec">How to clean</div>
        ${e.mode ? `<div class="row"><span>Mode</span>${this._chips("mode", this._options(e.mode), mode)}</div>` : ""}
        ${mode !== "mop" && fanSpeeds.length ? `<div class="row"><span>Suction</span>${this._chips("fan", fanSpeeds, vac.attributes.fan_speed)}</div>` : ""}
        ${mode !== "vacuum" && e.water ? `<div class="row"><span>Mop water</span>${this._chips("water", this._options(e.water), st(e.water))}</div>` : ""}
        ${mode !== "vacuum" && e.route ? `<div class="row"><span>Mop route</span>${this._chips("route", this._options(e.route), st(e.route))}</div>` : ""}
        ${this._config.passes !== false ? `<div class="row"><span>Passes</span>${this._chips("passes", [1, 2, 3], this._passes)}</div>` : ""}
        <button class="go" ${n ? "" : "disabled"}><ha-icon icon="mdi:play-circle"></ha-icon>${n ? `Clean ${n} room${n > 1 ? "s" : ""}` : "Pick rooms to clean"}</button>`;
    const overdue = e.parts.filter((p) => (hoursLeft(h.states[p.sensor]) ?? 1) <= 0).length;
    const dockWarn = e.problems.filter((id) => st(id) === "on").length + (["ok", "unknown", "unavailable", undefined].includes(st(e.dockError)) ? 0 : 1);
    const cfg = this._config;
    const tabs = TABS.filter((t) => t.id === "clean"
      || (t.id === "dock" && cfg.show_dock && (e.emptyMode || e.switches.length || e.problems.length))
      || (t.id === "care" && cfg.show_care && e.parts.length)
      || (t.id === "report" && cfg.show_report && e.count))
      .map((t) => ({ ...t, badge: t.id === "care" ? overdue : t.id === "dock" ? dockWarn : 0 }));
    const tab = tabs.some((t) => t.id === this._tab) ? this._tab : "clean";
    this.shadowRoot.innerHTML = `
      <style>${RoboVacuumBuddyCard.styles}</style>
      <ha-card>
        <div class="head">
          <ha-icon class="robot ${busy ? "spin" : ""}" icon="mdi:robot-vacuum"></ha-icon>
          <div class="who"><div class="name">${esc(title)}</div>
            <div class="muted">${esc(status)}${st(e.room) ? " · " + esc(st(e.room)) : ""}${busy && st(e.progress) ? " · " + esc(st(e.progress)) + "%" : ""}</div></div>
          ${e.battery ? `<div class="batt"><ha-icon icon="mdi:battery"></ha-icon>${esc(st(e.battery))}%</div>` : ""}
        </div>
        ${err && err !== "none" && err !== "unknown" ? `<div class="alert"><ha-icon icon="mdi:alert"></ha-icon>${esc(label(err))}</div>` : ""}
        <div class="controls">
          <button class="ctl" data-act="${vac.state === "cleaning" ? "pause" : "start"}"><ha-icon icon="mdi:${vac.state === "cleaning" ? "pause" : "play"}"></ha-icon>${vac.state === "cleaning" ? "Pause" : vac.state === "paused" ? "Resume" : "Clean all"}</button>
          <button class="ctl" data-act="return_to_base"><ha-icon icon="mdi:home-import-outline"></ha-icon>Dock</button>
          <button class="ctl" data-act="locate"><ha-icon icon="mdi:map-marker-question"></ha-icon>Find</button>
        </div>
        ${tabs.length > 1 ? `<div class="tabs">${tabs.map((t) => `<button class="tab ${t.id === tab ? "on" : ""}" data-tab="${t.id}"><ha-icon icon="${t.icon}"></ha-icon><span>${t.name}</span>${t.badge ? `<b class="badge">${t.badge}</b>` : ""}</button>`).join("")}</div>` : ""}
        ${tab === "dock" ? this._dockTab() : tab === "care" ? this._careTab() : tab === "report" ? this._reportTab() : cleanTab}
        <div class="foot">Robo Vacuum Buddy ${RVB_VERSION}</div>
      </ha-card>`;
    this._wire();
  }


  /** Short name for an entity: its friendly name without the robot/dock name in front. */
  _name(id) {
    const full = this._hass.states[id]?.attributes?.friendly_name || id;
    const robot = this._hass.states[this._config.entity]?.attributes?.friendly_name || "";
    let n = robot && full.startsWith(robot) ? full.slice(robot.length).trim() : full;
    n = n.replace(/^Dock\s+/i, "");
    return n.charAt(0).toUpperCase() + n.slice(1);
  }

  _dockTab() {
    const h = this._hass, e = this._ents, st = (id) => h.states[id]?.state;
    const warn = e.problems.filter((id) => st(id) === "on");
    const derr = st(e.dockError);
    const dryS = e.drying ? hoursLeft(h.states[e.drying]) * 60 : 0;
    let out = "";
    if (derr && !["ok", "unknown", "unavailable"].includes(derr)) out += `<div class="alert"><ha-icon icon="mdi:alert"></ha-icon><span style="flex:1">${esc(label(derr))}</span>${e.resolve ? `<button class="mini" data-press="${e.resolve}">Clear</button>` : ""}</div>`;
    out += warn.map((id) => `<div class="alert"><ha-icon icon="mdi:water-alert"></ha-icon>${esc(this._name(id))}</div>`).join("");
    if (!warn.length && (!derr || ["ok", "unknown", "unavailable"].includes(derr))) out += `<div class="ok"><ha-icon icon="mdi:check-circle-outline"></ha-icon>Dock is happy</div>`;
    if (dryS > 0) out += `<div class="muted" style="margin-top:8px">Drying the mop · ${Math.round(dryS)} min left</div>`;
    if (e.emptyMode) out += `<div class="sec">Auto-empty</div><div class="row">${this._chips("empty", this._options(e.emptyMode), st(e.emptyMode))}</div>`;
    if (e.switches.length) out += `<div class="sec">Settings</div>` + e.switches.map((id) =>
      `<div class="line"><span>${esc(this._name(id))}</span><ha-switch data-toggle="${id}" ${st(id) === "on" ? "checked" : ""}></ha-switch></div>`).join("");
    return out;
  }

  _careTab() {
    const h = this._hass, e = this._ents;
    return `<div class="sec">Parts</div>` + e.parts.map((p) => {
      const hrs = hoursLeft(h.states[p.sensor]);
      const due = hrs !== undefined && hrs <= 0, soon = hrs !== undefined && hrs > 0 && hrs < 10;
      const txt = hrs === undefined ? "Unknown" : due ? `Replace or clean now (${Math.round(-hrs)} h over)` : `${Math.round(hrs)} h left`;
      const armed = this._armed === p.button;
      const btn = p.button
        ? `<button class="mini ${armed ? "armed" : ""}" data-reset="${p.button}">${armed ? "Sure?" : "Reset"}</button>`
        : `<span class="muted small" title="Turn on this part's reset button on the robot's device page">No reset</span>`;
      return `<div class="part ${due ? "due" : soon ? "soon" : ""}"><ha-icon icon="${p.icon}"></ha-icon><div class="who"><div>${p.name}</div><div class="muted small">${txt}</div></div>${btn}</div>`;
    }).join("") + `<div class="muted small" style="margin-top:10px">Reset a part after you clean or replace it. Tap Reset, then Sure?</div>`;
  }

  _reportTab() {
    const h = this._hass, e = this._ents, num = (id) => parseFloat(h.states[id]?.state);
    const count = num(e.count), hrs = hoursLeft(h.states[e.totalTime]), area = num(e.totalArea);
    const fmt = (v, d = 0) => (isNaN(v) || v === undefined ? "–" : v.toLocaleString(undefined, { maximumFractionDigits: d }));
    const tile = (v, unit, name) => `<div class="stat"><div class="big">${v}<small>${unit}</small></div><div class="muted small">${name}</div></div>`;
    let out = `<div class="sec">All time</div><div class="stats">
      ${tile(fmt(count), "", "cleans")}${tile(fmt(hrs), "h", "cleaning")}${tile(fmt(area), "m²", "cleaned")}</div>`;
    if (count > 0) out += `<div class="sec">Average clean</div><div class="stats">
      ${tile(fmt(area / count, 1), "m²", "area")}${tile(fmt((hrs * 60) / count), "min", "time")}${tile(fmt(area / hrs, 1), "m²/h", "speed")}</div>`;
    const begin = h.states[e.lastBegin]?.state;
    if (begin && !isNaN(Date.parse(begin))) {
      const when = new Date(begin);
      out += `<div class="sec">Last clean</div><div class="line"><span>${when.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
        <span class="muted">${fmt(hoursLeft(h.states[e.lastTime]) * 60)} min · ${fmt(num(e.lastArea), 1)} m²</span></div>`;
    }
    return out;
  }

  _wire() {
    const root = this.shadowRoot, vac = this._config.entity, e = this._ents;
    root.querySelectorAll(".room").forEach((b) => b.addEventListener("click", () => {
      const id = Number(b.dataset.room);
      this._selected.has(id) ? this._selected.delete(id) : this._selected.add(id);
      this._render();
    }));
    root.querySelectorAll(".ctl").forEach((b) => b.addEventListener("click", () => this._call("vacuum", b.dataset.act, {}, { entity_id: vac })));
    root.querySelectorAll(".chips").forEach((g) => g.addEventListener("click", (ev) => {
      const b = ev.target.closest(".chip");
      if (!b) return;
      const v = b.dataset.value;
      if (g.dataset.group !== "passes") { this._pending[g.dataset.group] = v; this._render(); }
      const sel = (ent) => this._call("select", "select_option", { option: v }, { entity_id: ent });
      switch (g.dataset.group) {
        case "mode": sel(e.mode); break;
        case "water": sel(e.water); break;
        case "route": sel(e.route); break;
        case "empty": sel(e.emptyMode); break;
        case "fan": this._call("vacuum", "set_fan_speed", { fan_speed: v }, { entity_id: vac }); break;
        case "passes": this._passes = Number(v); this._render(); break;
      }
    }));
    root.querySelector(".go")?.addEventListener("click", () => this._cleanSelected());
    root.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => { this._tab = b.dataset.tab; this._armed = null; this._render(); }));
    root.querySelectorAll("[data-toggle]").forEach((sw) => sw.addEventListener("change", () =>
      this._call("switch", sw.checked ? "turn_on" : "turn_off", {}, { entity_id: sw.dataset.toggle })));
    root.querySelectorAll("[data-press]").forEach((b) => b.addEventListener("click", () => this._call("button", "press", {}, { entity_id: b.dataset.press })));
    root.querySelectorAll("[data-reset]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.reset;
      if (this._armed !== id) {
        this._armed = id; this._render();
        clearTimeout(this._armTimer);
        this._armTimer = setTimeout(() => { this._armed = null; this._render(); }, 4000);
        return;
      }
      this._armed = null;
      this._call("button", "press", {}, { entity_id: id });
      this._render();
    }));
  }

  async _cleanSelected() {
    const ids = this._rooms.filter((r) => this._selected.has(r.id)).map((r) => r.id);
    if (!ids.length) return;
    const vac = this._config.entity;
    if (BUSY.includes(this._hass.states[vac]?.state)) {
      await this._call("vacuum", "stop", {}, { entity_id: vac });
      await new Promise((r) => setTimeout(r, 3000));
    }
    await this._call("vacuum", "send_command",
      { command: "app_segment_clean", params: [{ segments: ids, repeat: this._passes }] }, { entity_id: vac });
    this._selected.clear();
    this._render();
  }
}

RoboVacuumBuddyCard.styles = `
  ha-card { padding: 16px; }
  .head { display:flex; align-items:center; gap:12px; }
  .robot { --mdc-icon-size: 40px; color: var(--primary-color); }
  .spin { animation: spin 3s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .who { flex:1; min-width:0; }
  .name { font-size: 1.15em; font-weight: 600; }
  .muted { color: var(--secondary-text-color); font-size: .9em; }
  .batt { display:flex; align-items:center; gap:2px; color: var(--secondary-text-color); }
  .alert { margin-top:12px; padding:8px 12px; border-radius:10px; display:flex; gap:8px; align-items:center;
    background: rgba(var(--rgb-error-color, 219,68,55), .12); color: var(--error-color, #db4437); }
  .warn { color: var(--error-color, #db4437); font-size:.9em; }
  .pad { padding: 8px; }
  .controls { display:flex; gap:8px; margin-top:14px; }
  .ctl, .room, .chip, .go { font: inherit; cursor:pointer; border:none; color: var(--primary-text-color); }
  .ctl { flex:1; display:flex; align-items:center; justify-content:center; gap:6px; padding:10px 6px; border-radius:12px;
    background: var(--secondary-background-color); }
  .sec { margin: 18px 0 8px; font-weight:600; color: var(--secondary-text-color); font-size:.85em; text-transform: uppercase; letter-spacing:.04em; }
  .rooms { display:grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap:8px; }
  .room { display:flex; align-items:center; gap:8px; padding:12px; border-radius:12px; background: var(--secondary-background-color); text-align:left; }
  .room.on { background: rgba(var(--rgb-primary-color, 3,169,244), .18); color: var(--primary-color); font-weight:600; }
  .row { display:flex; align-items:center; gap:10px; margin: 8px 0; flex-wrap: wrap; }
  .row > span { width: 80px; color: var(--secondary-text-color); font-size:.9em; }
  .chips { display:flex; gap:6px; flex-wrap:wrap; flex:1; }
  .chip { padding:6px 12px; border-radius:16px; background: var(--secondary-background-color); font-size:.9em; }
  .chip.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .go { width:100%; margin-top:16px; padding:14px; border-radius:14px; display:flex; align-items:center; justify-content:center; gap:8px;
    background: var(--primary-color); color: var(--text-primary-color, #fff); font-weight:600; font-size:1em; }
  .go[disabled] { opacity:.45; cursor:default; }
  .tabs { display:flex; gap:4px; margin-top:16px; padding:4px; border-radius:14px; background: var(--secondary-background-color); }
  .tab { flex:1; position:relative; display:flex; flex-direction:column; align-items:center; gap:2px; padding:8px 4px; border-radius:10px;
    font: inherit; font-size:.8em; cursor:pointer; border:none; background:none; color: var(--secondary-text-color); }
  .tab.on { background: var(--card-background-color, #fff); color: var(--primary-color); font-weight:600; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
  .badge { position:absolute; top:3px; right:calc(50% - 22px); min-width:16px; height:16px; border-radius:8px; font-size:.75em; line-height:16px;
    background: var(--error-color, #db4437); color:#fff; }
  .ok { margin-top:12px; display:flex; gap:8px; align-items:center; color: var(--success-color, #43a047); }
  .line { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px solid var(--divider-color); }
  .line:last-child { border-bottom:none; }
  .part { display:flex; align-items:center; gap:12px; padding:10px 12px; margin:6px 0; border-radius:12px; background: var(--secondary-background-color); }
  .part > ha-icon { color: var(--secondary-text-color); }
  .part.soon > ha-icon { color: var(--warning-color, #ffa600); }
  .part.due > ha-icon, .part.due .small { color: var(--error-color, #db4437); }
  .mini { font: inherit; font-size:.85em; cursor:pointer; border:none; padding:6px 14px; border-radius:14px;
    background: var(--card-background-color, #fff); color: var(--primary-color); min-width:72px; }
  .mini.armed { background: var(--error-color, #db4437); color:#fff; }
  .small { font-size:.8em; }
  .stats { display:grid; grid-template-columns: repeat(3, 1fr); gap:8px; }
  .stat { padding:12px; border-radius:12px; background: var(--secondary-background-color); }
  .big { font-size:1.4em; font-weight:600; }
  .big small { font-size:.55em; font-weight:400; margin-left:2px; color: var(--secondary-text-color); }
  .foot { margin-top:10px; text-align:right; font-size:.7em; color: var(--secondary-text-color); opacity:.6; }
`;


/** Full-page dashboard: one view per Roborock robot (or just the one picked), built from the robot itself. */
class RoboVacuumBuddyStrategy extends HTMLElement {
  static async generate(config, hass) {
    const robots = config.entity ? [config.entity]
      : Object.values(hass.entities || {}).filter((e) => e.platform === "roborock" && e.entity_id.startsWith("vacuum.") && !e.hidden).map((e) => e.entity_id);
    if (!robots.length) {
      return { views: [{ title: "Robo Vacuum Buddy", cards: [{ type: "markdown",
        content: "## No Roborock robot found\nAdd the **Roborock** integration first (Settings → Devices & services), then reload this page." }] }] };
    }
    return { title: "Vacuum", views: robots.map((id) => RoboVacuumBuddyStrategy.view(id, hass, robots.length > 1)) };
  }

  static view(id, hass, many) {
    const e = findEntities(hass, id);
    const name = hass.states[id]?.attributes?.friendly_name || "Vacuum";
    const sections = [{ type: "grid", column_span: 2, cards: [{ type: "custom:robo-vacuum-buddy-card", entity: id, title: name }] }];
    if (e.image) sections.push({ type: "grid", cards: [
      { type: "heading", heading: "Map", icon: "mdi:map-outline" },
      { type: "picture-entity", entity: e.image, show_name: false, show_state: false },
    ] });
    const hist = [id, e.battery].filter(Boolean);
    const side = [{ type: "heading", heading: "Last 24 hours", icon: "mdi:history" },
      { type: "history-graph", hours_to_show: 24, entities: hist }];
    if (e.count) side.push({ type: "heading", heading: "Cleans per week", icon: "mdi:chart-bar" },
      { type: "statistics-graph", entities: [e.count], stat_types: ["change"], period: "week", days_to_show: 84, chart_type: "bar", hide_legend: true });
    sections.push({ type: "grid", cards: side });
    return {
      title: many ? name : "Vacuum",
      path: id.split(".")[1].replace(/_/g, "-"),
      icon: "mdi:robot-vacuum",
      type: "sections",
      max_columns: 3,
      sections,
    };
  }
}

class RoboVacuumBuddyCardEditor extends HTMLElement {
  setConfig(config) { this._config = config; this._render(); }
  set hass(hass) { this._hass = hass; this._render(); }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => ({ entity: "Your Roborock vacuum", title: "Title (optional)", passes: "Show 'passes' (clean rooms 1-3 times)", show_dock: "Dock tab", show_care: "Care tab (parts and resets)", show_report: "Report tab" }[s.name] || s.name);
      this._form.addEventListener("value-changed", (ev) => {
        this._config = { ...this._config, ...ev.detail.value };
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._config }, bubbles: true, composed: true }));
      });
      const intro = document.createElement("p");
      intro.style.cssText = "margin:0 0 12px;color:var(--secondary-text-color)";
      intro.textContent = "Pick your robot. Robo Vacuum Buddy finds its settings and reads your rooms from the robot by itself.";
      this.append(intro, this._form);
    }
    this._form.hass = this._hass;
    this._form.data = { passes: true, show_dock: true, show_care: true, show_report: true, ...this._config };
    this._form.schema = [
      { name: "entity", required: true, selector: { entity: { filter: { domain: "vacuum", integration: "roborock" } } } },
      { name: "title", selector: { text: {} } },
      { name: "passes", selector: { boolean: {} } },
      { name: "show_dock", selector: { boolean: {} } },
      { name: "show_care", selector: { boolean: {} } },
      { name: "show_report", selector: { boolean: {} } },
    ];
  }
}

if (!customElements.get("robo-vacuum-buddy-card")) {
  customElements.define("robo-vacuum-buddy-card", RoboVacuumBuddyCard);
  customElements.define("robo-vacuum-buddy-card-editor", RoboVacuumBuddyCardEditor);
  customElements.define("ll-strategy-dashboard-robo-vacuum-buddy", RoboVacuumBuddyStrategy);
  window.customStrategies = window.customStrategies || [];
  window.customStrategies.push({
    type: "robo-vacuum-buddy",
    strategyType: "dashboard",
    name: "Robo Vacuum Buddy",
    description: "A full vacuum page for your Roborock: controls, rooms, dock, parts care, report, map and history.",
    documentationURL: "https://github.com/avrillica/robo-vacuum-buddy",
  });
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "robo-vacuum-buddy-card",
    name: "Robo Vacuum Buddy",
    description: "Room cleaning, dock, parts care and a report for Roborock vacuums. Pick your robot and it sets itself up.",
    preview: false,
    documentationURL: "https://github.com/avrillica/robo-vacuum-buddy",
  });
  console.info(`%c ROBO VACUUM BUDDY %c ${RVB_VERSION} `, "background:#03a9f4;color:#fff;border-radius:3px 0 0 3px", "background:#555;color:#fff;border-radius:0 3px 3px 0");
}
