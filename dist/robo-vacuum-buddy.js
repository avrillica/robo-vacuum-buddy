/*! Robo Vacuum Buddy - a control card for Roborock vacuums in Home Assistant.
 *  Unofficial; not affiliated with Roborock. MIT License. */
const RVB_VERSION = "0.1.0";

const LABELS = {
  vacuum: "Vacuum", vac_and_mop: "Vac & mop", mop: "Mop", smart_mode: "Smart",
  quiet: "Quiet", balanced: "Balanced", turbo: "Turbo", max: "Max", max_plus: "Max+",
  low: "Low", medium: "Medium", high: "High",
  standard: "Standard", deep: "Deep", deep_plus: "Deep+", fast: "Fast",
};
const HIDDEN_OPTIONS = ["custom", "custom_water_flow", "off", "unknown"];
const BUSY = ["cleaning", "paused", "returning"];

const label = (v) => LABELS[v] || String(v).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Find the robot's related entities by device + translation key, so it works whatever they are named. */
export function findEntities(hass, vacuumId) {
  const reg = hass.entities || {};
  const device = reg[vacuumId]?.device_id;
  const mine = Object.values(reg).filter((e) => device && e.device_id === device);
  const byKey = (domain, key) => mine.find((e) => e.entity_id.startsWith(domain + ".") && e.translation_key === key)?.entity_id;
  const bySuffix = (domain, suffix) => mine.find((e) => e.entity_id.startsWith(domain + ".") && e.entity_id.endsWith(suffix))?.entity_id;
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
  };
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
    this._config = { passes: true, ...config };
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
    const ids = [this._config.entity, ...Object.values(this._ents)].filter(Boolean);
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
        <div class="sec">Rooms</div>
        ${rooms}
        <div class="sec">How to clean</div>
        ${e.mode ? `<div class="row"><span>Mode</span>${this._chips("mode", this._options(e.mode), mode)}</div>` : ""}
        ${mode !== "mop" && fanSpeeds.length ? `<div class="row"><span>Suction</span>${this._chips("fan", fanSpeeds, vac.attributes.fan_speed)}</div>` : ""}
        ${mode !== "vacuum" && e.water ? `<div class="row"><span>Mop water</span>${this._chips("water", this._options(e.water), st(e.water))}</div>` : ""}
        ${mode !== "vacuum" && e.route ? `<div class="row"><span>Mop route</span>${this._chips("route", this._options(e.route), st(e.route))}</div>` : ""}
        ${this._config.passes !== false ? `<div class="row"><span>Passes</span>${this._chips("passes", [1, 2, 3], this._passes)}</div>` : ""}
        <button class="go" ${n ? "" : "disabled"}><ha-icon icon="mdi:play-circle"></ha-icon>${n ? `Clean ${n} room${n > 1 ? "s" : ""}` : "Pick rooms to clean"}</button>
        <div class="foot">Robo Vacuum Buddy ${RVB_VERSION}</div>
      </ha-card>`;
    this._wire();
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
        case "fan": this._call("vacuum", "set_fan_speed", { fan_speed: v }, { entity_id: vac }); break;
        case "passes": this._passes = Number(v); this._render(); break;
      }
    }));
    root.querySelector(".go")?.addEventListener("click", () => this._cleanSelected());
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
  .foot { margin-top:10px; text-align:right; font-size:.7em; color: var(--secondary-text-color); opacity:.6; }
`;

class RoboVacuumBuddyCardEditor extends HTMLElement {
  setConfig(config) { this._config = config; this._render(); }
  set hass(hass) { this._hass = hass; this._render(); }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => ({ entity: "Your Roborock vacuum", title: "Title (optional)", passes: "Show 'passes' (clean rooms 1-3 times)" }[s.name] || s.name);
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
    this._form.data = { passes: true, ...this._config };
    this._form.schema = [
      { name: "entity", required: true, selector: { entity: { filter: { domain: "vacuum", integration: "roborock" } } } },
      { name: "title", selector: { text: {} } },
      { name: "passes", selector: { boolean: {} } },
    ];
  }
}

if (!customElements.get("robo-vacuum-buddy-card")) {
  customElements.define("robo-vacuum-buddy-card", RoboVacuumBuddyCard);
  customElements.define("robo-vacuum-buddy-card-editor", RoboVacuumBuddyCardEditor);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "robo-vacuum-buddy-card",
    name: "Robo Vacuum Buddy",
    description: "Room cleaning and cleaning settings for Roborock vacuums. Pick your robot and it sets itself up.",
    preview: false,
    documentationURL: "https://github.com/avrillica/robo-vacuum-buddy",
  });
  console.info(`%c ROBO VACUUM BUDDY %c ${RVB_VERSION} `, "background:#03a9f4;color:#fff;border-radius:3px 0 0 3px", "background:#555;color:#fff;border-radius:0 3px 3px 0");
}
