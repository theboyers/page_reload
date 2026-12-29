# Privacy Policy for Page Reload

**Last updated:** December 29, 2026

Page Reload is designed with privacy in mind. It does not collect, store, transmit, or share any personal information, browsing history, or usage analytics.

## Data Collection and Storage

Page Reload makes **no network requests** and does not send any data off your device.

All extension data is stored **locally on your device** using `chrome.storage.local` and `localStorage`:

- **Per-tab reload settings and state**: Your chosen reload interval, bypass-cache setting, URL-lock option, random jitter setting, reload limit, active hours window, and current timer state are stored locally per tab (`tab_<tabId>`) so timers continue working across browser service worker restarts. This data is automatically deleted when you stop the timer or close the tab.
- **Theme preference**: Your light/dark/auto theme selection is stored locally so the popup remembers your preference.

Page Reload does **not** use `chrome.storage.sync`, cookies, telemetry, crash reporting, or third-party services.

## Permissions

Page Reload requests only the minimum permissions needed to function:

- **`tabs`**: Used locally to read the active tab's URL when "Lock to URL" is enabled, reload the tab on schedule, update the extension badge, and clean up saved state when a tab is closed. Tab URLs are never logged externally or transmitted.
- **`alarms`**: Used to schedule reliable background reload timers.
- **`storage`**: Used to persist your local tab timer settings and theme preference on your device.

## Data Sharing

We do not sell, rent, or share any user data with third parties, because we never collect or receive any user data in the first place.

## Data Deletion

You can clear all stored extension data at any time by:
- Clicking **Stop** in the Page Reload popup for a tab,
- Closing the tab, or
- Uninstalling the Page Reload extension (which removes all `chrome.storage.local` and `localStorage` data associated with it).

## Changes to This Policy

If Page Reload's data practices ever change, this policy will be updated in the repository with a new "Last updated" date.

## Contact

If you have any questions about this privacy policy, please open an issue at:
https://github.com/theboyers/page_reload/issues
