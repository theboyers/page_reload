// Service worker: handles alarm-triggered reloads, badge state, and cleanup.
// State is stored in chrome.storage.local under keys like "tab_<tabId>".
// Alarms are named "reload_<tabId>".

import {
  isValidInterval,
  getRandomJitterInterval,
  isValidWindowMinutes,
  isWithinWindow,
  getMinutesUntilWindowStart,
  isRestrictedUrl,
  setBadgeOn,
  setBadgePaused,
  setBadgeSleeping,
  clearBadge,
} from './shared.js';

function normalizeUrl(urlStr) {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr);
    return `${u.origin}${u.pathname.replace(/\/$/, '')}${u.search}`;
  } catch (_) {
    return urlStr;
  }
}

function isDifferentUrl(urlA, urlB) {
  return normalizeUrl(urlA) !== normalizeUrl(urlB);
}

function isValidState(state) {
  if (state === null || typeof state !== 'object') return false;
  const hasWindow = state.windowStart !== undefined || state.windowEnd !== undefined;
  const windowValid = !hasWindow || (
    isValidWindowMinutes(state.windowStart) && isValidWindowMinutes(state.windowEnd)
  );
  return (
    isValidInterval(state.interval) &&
    typeof state.bypassCache === 'boolean' &&
    (state.paused === undefined || typeof state.paused === 'boolean') &&
    (state.lockUrl === undefined || typeof state.lockUrl === 'boolean') &&
    (state.jitter === undefined || typeof state.jitter === 'boolean') &&
    (state.maxReloads === undefined || (Number.isInteger(state.maxReloads) && state.maxReloads > 0)) &&
    (state.reloadCount === undefined || (Number.isInteger(state.reloadCount) && state.reloadCount >= 0)) &&
    (state.url === undefined || typeof state.url === 'string') &&
    (state.remainingSeconds === undefined || (Number.isInteger(state.remainingSeconds) && state.remainingSeconds > 0)) &&
    windowValid
  );
}

async function restoreAndCleanupOnStartup() {
  const openTabs = await chrome.tabs.query({});
  const tabMap = new Map(openTabs.map(t => [t.id, t]));
  const allAlarms = await chrome.alarms.getAll();
  const allData = await chrome.storage.local.get(null);

  // Clear orphaned alarms for tabs that are no longer open
  for (const alarm of allAlarms) {
    if (!alarm.name.startsWith('reload_')) continue;
    const tabId = parseInt(alarm.name.slice(7), 10);
    if (!tabMap.has(tabId)) {
      await chrome.alarms.clear(alarm.name);
    }
  }

  // Validate stored tabs against open tabs and URLs, restoring valid badges
  for (const [key, state] of Object.entries(allData)) {
    if (!key.startsWith('tab_')) continue;
    const tabId = parseInt(key.slice(4), 10);
    const tab = tabMap.get(tabId);

    // Clean up if tab doesn't exist, state is invalid, URL is restricted, or URL mismatched (reassigned ID on restart)
    const shouldLock = state.lockUrl !== false;
    if (
      !tab ||
      !isValidState(state) ||
      (tab.url && isRestrictedUrl(tab.url)) ||
      (shouldLock && state.url && tab.url && isDifferentUrl(tab.url, state.url))
    ) {
      await chrome.storage.local.remove(key);
      await chrome.alarms.clear(`reload_${tabId}`);
      continue;
    }

    try {
      if (state.paused === true) {
        await setBadgePaused(tabId);
      } else if (typeof state.windowStart === 'number' && typeof state.windowEnd === 'number' && !isWithinWindow(state.windowStart, state.windowEnd)) {
        await setBadgeSleeping(tabId, state.windowStart);
      } else {
        await setBadgeOn(tabId, state.interval, state.jitter);
      }
    } catch (_) {
      await chrome.storage.local.remove(key);
      await chrome.alarms.clear(`reload_${tabId}`);
      try { await clearBadge(tabId); } catch (_) {}
    }
  }
}

// Clean up orphaned records and restore visual badge state on startup
chrome.runtime.onStartup.addListener(restoreAndCleanupOnStartup);
chrome.runtime.onInstalled.addListener(restoreAndCleanupOnStartup);

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm.name.startsWith('reload_')) return;

  const tabId = parseInt(alarm.name.slice(7), 10);
  if (!Number.isInteger(tabId) || tabId <= 0) {
    chrome.alarms.clear(alarm.name);
    return;
  }

  const key = `tab_${tabId}`;
  const result = await chrome.storage.local.get(key);
  const state = result[key];

  if (!isValidState(state)) {
    await chrome.storage.local.remove(key);
    chrome.alarms.clear(alarm.name);
    return;
  }

  if (state.paused === true) {
    // Alarm shouldn't exist while paused, but clear it if one leaked through
    chrome.alarms.clear(alarm.name);
    return;
  }

  // Check active hours window — sleep until the window opens instead of reloading
  if (typeof state.windowStart === 'number' && typeof state.windowEnd === 'number') {
    if (!isWithinWindow(state.windowStart, state.windowEnd)) {
      await setBadgeSleeping(tabId, state.windowStart);
      chrome.alarms.create(alarm.name, {
        delayInMinutes: getMinutesUntilWindowStart(state.windowStart)
      });
      return;
    }
  }

  // Fetch the tab to confirm it still exists and verify URL
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch (_) {
    // Tab was closed — clean up
    await chrome.storage.local.remove(key);
    chrome.alarms.clear(alarm.name);
    try { await clearBadge(tabId); } catch (_) {}
    return;
  }

  // Clean up if tab URL is restricted
  if (tab.url && isRestrictedUrl(tab.url)) {
    await chrome.storage.local.remove(key);
    chrome.alarms.clear(alarm.name);
    try { await clearBadge(tabId); } catch (_) {}
    return;
  }

  // Verify tab URL if lockUrl is enabled (default true)
  const shouldLock = state.lockUrl !== false;
  if (shouldLock && state.url && tab.url && isDifferentUrl(tab.url, state.url)) {
    await chrome.storage.local.remove(key);
    chrome.alarms.clear(alarm.name);
    try { await clearBadge(tabId); } catch (_) {}
    return;
  }

  // If lockUrl is disabled, track the new URL
  if (!shouldLock && tab.url && state.url !== tab.url) {
    state.url = tab.url;
    await chrome.storage.local.set({ [key]: state });
  }

  try {
    await chrome.tabs.reload(tabId, { bypassCache: state.bypassCache });

    // Handle reload count limit
    if (typeof state.maxReloads === 'number') {
      const newCount = (state.reloadCount || 0) + 1;
      if (newCount >= state.maxReloads) {
        // Limit reached — stop after this reload
        await chrome.storage.local.remove(key);
        chrome.alarms.clear(alarm.name);
        try { await clearBadge(tabId); } catch (_) {}
        return;
      }
      await chrome.storage.local.set({ [key]: { ...state, reloadCount: newCount } });
    }

    // If jitter is enabled, schedule the next one-shot alarm with randomized delay
    if (state.jitter) {
      const nextDelay = getRandomJitterInterval(state.interval);
      chrome.alarms.create(alarm.name, { delayInMinutes: nextDelay / 60 });
    } else if (!alarm.periodInMinutes) {
      // Waking from sleep or resuming from pause — restore the repeating alarm
      chrome.alarms.create(alarm.name, {
        delayInMinutes: state.interval / 60,
        periodInMinutes: state.interval / 60
      });
    }

    // Re-affirm badge each cycle (badge is lost if service worker was killed)
    await setBadgeOn(tabId, state.interval, state.jitter);
  } catch (_) {
    // Tab was closed or navigated to a restricted URL — clean up
    await chrome.storage.local.remove(key);
    chrome.alarms.clear(alarm.name);
    try { await clearBadge(tabId); } catch (_) {}
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await chrome.storage.local.remove(`tab_${tabId}`);
  await chrome.alarms.clear(`reload_${tabId}`);
  try { await clearBadge(tabId); } catch (_) {}
});

// Chrome clears tab-specific badge overrides on navigation (including reloads).
// Re-apply the badge whenever a tracked tab finishes loading.
// The event filter restricts firing to status changes only, skipping title/favicon updates.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const key = `tab_${tabId}`;
  const result = await chrome.storage.local.get(key);
  const state = result[key];
  if (!isValidState(state)) return;

  const currentUrl = (tab && tab.url) ? tab.url : (changeInfo.url || '');
  if (currentUrl && isRestrictedUrl(currentUrl)) {
    // Tab navigated to a restricted browser internal page — cancel reloader
    await chrome.storage.local.remove(key);
    await chrome.alarms.clear(`reload_${tabId}`);
    try { await clearBadge(tabId); } catch (_) {}
    return;
  }

  const shouldLock = state.lockUrl !== false;

  if (shouldLock && state.url && currentUrl && isDifferentUrl(currentUrl, state.url)) {
    // Tab navigated away to a different URL — cancel reloader immediately
    await chrome.storage.local.remove(key);
    await chrome.alarms.clear(`reload_${tabId}`);
    try { await clearBadge(tabId); } catch (_) {}
    return;
  }

  // If lockUrl is disabled and page navigated, update state.url
  if (!shouldLock && currentUrl && state.url !== currentUrl) {
    state.url = currentUrl;
    await chrome.storage.local.set({ [key]: state });
  }

  if (state.paused === true) {
    await setBadgePaused(tabId);
  } else if (typeof state.windowStart === 'number' && typeof state.windowEnd === 'number' && !isWithinWindow(state.windowStart, state.windowEnd)) {
    await setBadgeSleeping(tabId, state.windowStart);
  } else {
    await setBadgeOn(tabId, state.interval, state.jitter);
  }
});
