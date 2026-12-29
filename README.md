# Page Reload

A Chrome extension that reloads the current tab on a timer. That's it.

Pick an interval, hit Start, and the tab reloads itself until you tell it to stop. Good for dashboards, monitoring pages, live scoreboards, or anything else that doesn't auto-refresh on its own.

---

## Installation

The extension isn't on the Chrome Web Store yet. Install it manually:

1. Download the latest `page-reload-vX.X.X.zip` from [Releases](../../releases)
2. Open `chrome://extensions`
3. Enable **Developer mode** (top-right toggle)
4. Drag and drop the `.zip` onto the page

You'll see the extension icon appear in your toolbar.

---

## Usage

Click the extension icon on any tab.

- Pick a reload interval — 1m, 2m, 5m, 10m, 15m, 30m, or 1h, or enter a **custom interval** (any value from 1 minute up to 24 hours)
- Toggle **Bypass cache** if you want Chrome to skip cached resources and pull fresh content every time
- Toggle **Lock to URL** (enabled by default) to automatically stop reloading if the tab navigates to a different page or URL
- Toggle **Random jitter** to vary the interval by ±15% on each cycle (helps avoid rate limiting or bot detection on monitored pages)
- Optionally set a **reload limit** — the extension stops itself after N reloads
- Optionally set **Active hours** — reloads only fire inside the time window you choose; overnight windows (e.g. 10 PM – 6 AM) work too
- Click **Start**

The toolbar icon gets an **ON** badge and a countdown shows how long until the next reload.

**Pause / Resume** — click Pause to freeze the timer without losing your settings. The badge shows `||` while paused. Click Resume to pick up exactly where you left off.

**Stop** — cancels the reload entirely and clears all settings for that tab.

Each tab is tracked independently, so you can have different intervals (and different options) running on different tabs at the same time.

---

## Building from source

Requires PowerShell 5.1+.

```powershell
.\build.ps1 -Clean
```

This produces two packages in `dist\`:

- `page-reload-vX.X.X-chrome.zip` — for Chrome and Edge
- `page-reload-vX.X.X-firefox.xpi` — for Firefox

---

## Permissions

| Permission | Why |
|---|---|
| `tabs` | Read the active tab's URL across reloads and navigation, manage per-tab badge state, and clean up tabs on startup |
| `alarms` | Schedule repeating reloads (more reliable than `setInterval` in a service worker) |
| `storage` | Persist interval, cache, limit, and window settings across service worker restarts |

No network access. No data leaves your machine.

---

## Browser support

Chrome 120+, Microsoft Edge 120+, and Firefox 140+ (Manifest V3).

`build.ps1` produces both a Chrome/Edge `.zip` package and a Firefox `.xpi` package from the same source. Chrome and Edge can load the `.zip` via their extensions page; Firefox can load the `.xpi` temporarily from `about:debugging#/runtime/this-firefox`.

---

## Development

This app is built using agentic coding with Claude, Gemini, and DeepSeek agents.
