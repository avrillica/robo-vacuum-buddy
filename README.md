# Robo Vacuum Buddy

A ready-made Home Assistant control card for **Roborock** vacuums. Pick your robot and it sets itself up: it finds the robot's settings and reads your rooms straight from the robot. No YAML, no helpers, no scripts.

*Unofficial community project. Not affiliated with or endorsed by Roborock.*

![Robo Vacuum Buddy card](https://raw.githubusercontent.com/avrillica/robo-vacuum-buddy/main/docs/screenshot.png)

## What you get

- **Status at a glance:** what the robot is doing, which room it's in, battery and progress. Errors show up in plain words.
- **Clean all, Dock and Find** buttons.
- **Room cleaning:** tap the rooms you want, then **Clean**. Rooms come from your robot's map, so they match the Roborock app.
- **How to clean:** mode (vacuum, vacuum & mop, mop), suction, mop water and mop route, plus how many passes (1–3). Settings that don't apply hide themselves, e.g. mop settings in vacuum-only mode.

- **Dock tab:** dock warnings (with a Clear button for dock errors), auto-empty mode, and all the robot's and dock's on/off settings.
- **Care tab:** hours left for each part (brushes, filter, sensors, dock strainer), overdue parts in red, and a Reset button beside each. Tap Reset, then Sure?
- **Report tab:** all-time cleans, hours and area, your average clean, and your last clean.
- **Full vacuum page:** a whole dashboard built from your robot, with the card, the map and history.

## Requirements

- Home Assistant 2025.4 or newer
- The built-in [Roborock integration](https://www.home-assistant.io/integrations/roborock/), set up with your robot
- Rooms mapped in the Roborock app

## Install

**HACS / Marketplace:** add `https://github.com/avrillica/robo-vacuum-buddy` as a custom repository (type: Dashboard), download **Robo Vacuum Buddy**, then refresh your browser.

**Manual:** copy `dist/robo-vacuum-buddy.js` to `/config/www/` and add `/local/robo-vacuum-buddy.js` as a JavaScript module under **Settings → Dashboards → ⋮ → Resources**.

## Set up

1. Open a dashboard, **Edit → Add card**, search for **Robo Vacuum Buddy**.
2. Pick your Roborock vacuum. That's it.

Or in YAML:

```yaml
type: custom:robo-vacuum-buddy-card
entity: vacuum.my_roborock
title: Downstairs        # optional
passes: true             # optional, show the 1-3 passes picker
show_dock: true          # optional, Dock tab
show_care: true          # optional, Care tab
show_report: true        # optional, Report tab
```

### Full vacuum page

A ready-made dashboard: the card, the map, the last 24 hours and cleans per week. It builds itself from your robot, with one page per robot if you have more than one.

1. **Settings → Dashboards → Add dashboard.** If **Robo Vacuum Buddy** is in the list, pick it and you're done.
2. Otherwise pick **New dashboard from scratch**, name it (e.g. *Vacuum*), and open it.
3. **Edit (pencil) → ⋮ → Raw configuration editor**, replace everything with the lines below, and **Save**:

```yaml
strategy:
  type: custom:robo-vacuum-buddy
  entity: vacuum.my_roborock   # optional; leave it out to get a page for every Roborock
```

The page keeps itself up to date. To change it by hand, use **⋮ → Take control** (it then stops updating by itself).

## How it works

Robo Vacuum Buddy only uses what the Roborock integration already provides:

- rooms via `roborock.get_maps`
- room cleaning via `vacuum.send_command` with `app_segment_clean`
- settings via the robot's own select entities and `vacuum.set_fan_speed`

It finds those entities by device and by Home Assistant's internal keys, so renamed entities still work.

## Testing

`tests/` holds a browser test with a fake Home Assistant. Run `python3 -m http.server 8765` in the repo root, then `python3 tests/run.py` (needs Playwright).

## License

MIT
