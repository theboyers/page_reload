'use strict';

import {
  MIN_INTERVAL,
  MAX_INTERVAL,
  isValidInterval,
  getRandomJitterInterval,
  isWithinWindow,
  getMinutesUntilWindowStart,
  isRestrictedUrl,
  setBadgeOn,
  setBadgePaused,
  setBadgeSleeping,
  clearBadge,
} from './shared.js';

const PRESET_INTERVALS = new Set([60, 120, 300, 600, 900, 1800, 3600]);

// Cache DOM references once — avoids repeated lookups on every render.
const dom = {
  statusBadge:           document.getElementById('status-badge'),
  tabUrl:                document.getElementById('tab-url'),
  restrictedNotice:      document.getElementById('restricted-notice'),
  intervalBtns:          document.querySelectorAll('.interval-btn'),
  bypassCache:           document.getElementById('bypass-cache'),
  bypassCacheRow:        document.getElementById('bypass-cache-row'),
  lockUrl:               document.getElementById('lock-url'),
  lockUrlRow:            document.getElementById('lock-url-row'),
  jitter:                document.getElementById('jitter'),
  jitterRow:             document.getElementById('jitter-row'),
  actionBtn:             document.getElementById('action-btn'),
  stopBtn:               document.getElementById('stop-btn'),
  countdown:             document.getElementById('countdown'),
  countdownLabel:        document.getElementById('countdown-label'),
  countdownPrefix:       document.getElementById('countdown-prefix'),
  countdownValue:        document.getElementById('countdown-value'),
  countdownSuffix:       document.getElementById('countdown-suffix'),
  limitRow:              document.getElementById('limit-row'),
  limitToggle:           document.getElementById('limit-toggle'),
  limitCount:            document.getElementById('limit-count'),
  limitDesc:             document.getElementById('limit-desc'),
  reloadProgress:        document.getElementById('reload-progress'),
  reloadCountCurrent:    document.getElementById('reload-count-current'),
  reloadCountMax:        document.getElementById('reload-count-max'),
  customIntervalRow:     document.getElementById('custom-interval-row'),
  customIntervalValue:   document.getElementById('custom-interval-value'),
  customIntervalUnit:    document.getElementById('custom-interval-unit'),
  customIntervalError:   document.getElementById('custom-interval-error'),
  windowRow:             document.getElementById('window-row'),
  windowToggle:          document.getElementById('window-toggle'),
  windowStart:           document.getElementById('window-start'),
  windowEnd:             document.getElementById('window-end'),
  windowDesc:            document.getElementById('window-desc'),
  timeWindowRow:         document.getElementById('time-window-row'),
  themeControl:          document.getElementById('theme-control'),
  themeDesc:             document.getElementById('theme-desc'),
  themeBtns:             document.querySelectorAll('.segment-btn'),
};

const THEME_KEY = 'theme';
const THEME_MODES = new Set(['auto', 'light', 'dark']);
const darkSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');

let currentTabId = null;
let currentTabUrl = '';
let countdownTimer = null;
let cachedTabState = null;
let cachedTargetEpoch = null;
let currentTheme = 'auto';

// ── Theme ──────────────────────────────────────────────────────────────────

function readStoredTheme() {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (THEME_MODES.has(stored)) return stored;
  } catch (err) {
    // localStorage may be unavailable; fall back to auto.
  }
  return 'auto';
}

function getThemeDescription(theme) {
  if (theme === 'light') return 'Always light';
  if (theme === 'dark') return 'Always dark';
  return darkSchemeQuery.matches ? 'Follows browser (Dark)' : 'Follows browser (Light)';
}

function renderThemeUI() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', currentTheme === 'auto' ? 'light dark' : currentTheme);
  }

  if (dom.themeDesc) {
    dom.themeDesc.textContent = getThemeDescription(currentTheme);
  }

  dom.themeBtns.forEach(btn => {
    const selected = btn.dataset.theme === currentTheme;
    btn.classList.toggle('selected', selected);
    btn.setAttribute('aria-pressed', String(selected));
  });
}

function persistTheme(theme) {
  try {
    if (theme === 'auto') {
      localStorage.removeItem(THEME_KEY);
    } else {
      localStorage.setItem(THEME_KEY, theme);
    }
  } catch (err) {
    // Ignore storage failures; the theme still applies for this session.
  }
  chrome.storage.local.set({ [THEME_KEY]: theme });
}

function applyTheme(theme, persist = false) {
  currentTheme = THEME_MODES.has(theme) ? theme : 'auto';
  renderThemeUI();
  if (persist) {
    persistTheme(currentTheme);
  }
}

function initTheme() {
  applyTheme(readStoredTheme());

  if (dom.themeControl) {
    dom.themeControl.addEventListener('click', (e) => {
      const btn = e.target.closest('.segment-btn');
      if (!btn || !dom.themeControl.contains(btn)) return;
      const theme = btn.dataset.theme;
      if (!THEME_MODES.has(theme) || theme === currentTheme) return;
      applyTheme(theme, true);
    });
  }

  const onSchemeChange = () => {
    if (currentTheme === 'auto') {
      renderThemeUI();
    }
  };
  if (typeof darkSchemeQuery.addEventListener === 'function') {
    darkSchemeQuery.addEventListener('change', onSchemeChange);
  } else if (typeof darkSchemeQuery.addListener === 'function') {
    darkSchemeQuery.addListener(onSchemeChange);
  }
}

// ── Initialisation ─────────────────────────────────────────────────────────

async function init() {
  initTheme();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    dom.actionBtn.disabled = true;
    dom.tabUrl.textContent = 'No active tab';
    return;
  }
  currentTabId = tab.id;
  currentTabUrl = tab.url || '';

  dom.tabUrl.textContent = tab.url || '—';
  dom.tabUrl.title = tab.url || '';

  await refreshUI();
}

// ── State helpers ──────────────────────────────────────────────────────────

async function getTabState() {
  const key = `tab_${currentTabId}`;
  const result = await chrome.storage.local.get(key);
  return result[key] || null;
}

async function getAlarm() {
  return chrome.alarms.get(`reload_${currentTabId}`);
}

// ── UI rendering ───────────────────────────────────────────────────────────

async function refreshUI() {
  const state = await getTabState();
  renderUI(state);
}

function renderUI(state) {
  cachedTabState = state;
  const isRestricted = isRestrictedUrl(currentTabUrl);
  dom.restrictedNotice.classList.toggle('hidden', !isRestricted);

  if (isRestricted) {
    dom.statusBadge.textContent = 'Inactive';
    dom.statusBadge.className = 'badge';
    dom.actionBtn.textContent = 'Start';
    dom.actionBtn.disabled = true;
    dom.actionBtn.classList.remove('stop', 'pause');
    dom.stopBtn.classList.add('hidden');
    dom.intervalBtns.forEach(btn => { btn.disabled = true; });
    dom.customIntervalValue.disabled = true;
    dom.customIntervalUnit.disabled = true;
    dom.customIntervalError.classList.remove('visible');
    dom.bypassCacheRow.style.pointerEvents = 'none';
    dom.bypassCacheRow.style.opacity = '0.5';
    dom.lockUrlRow.style.pointerEvents = 'none';
    dom.lockUrlRow.style.opacity = '0.5';
    dom.jitterRow.style.pointerEvents = 'none';
    dom.jitterRow.style.opacity = '0.5';
    dom.limitRow.style.pointerEvents = 'none';
    dom.limitRow.style.opacity = '0.5';
    dom.windowRow.style.pointerEvents = 'none';
    dom.windowRow.style.opacity = '0.5';
    dom.windowStart.disabled = true;
    dom.windowEnd.disabled = true;
    dom.countdown.classList.add('hidden');
    stopCountdown();
    return;
  }

  const isActive = !!state && !state.paused;
  const isPaused = !!state && state.paused === true;
  const hasConfig = isActive || isPaused;
  const hasLimit = !!state && typeof state.maxReloads === 'number';
  const isSleeping = isActive && typeof state.windowStart === 'number' && typeof state.windowEnd === 'number' && !isWithinWindow(state.windowStart, state.windowEnd);

  // Status badge
  if (isSleeping) {
    dom.statusBadge.textContent = 'Sleeping';
    dom.statusBadge.className = 'badge sleeping';
  } else if (isActive) {
    dom.statusBadge.textContent = 'Active';
    dom.statusBadge.className = 'badge active';
  } else if (isPaused) {
    dom.statusBadge.textContent = 'Paused';
    dom.statusBadge.className = 'badge paused';
  } else {
    dom.statusBadge.textContent = 'Inactive';
    dom.statusBadge.className = 'badge';
  }

  // Interval buttons
  const selectedInterval = state ? state.interval : getSelectedInterval();
  const isCustom = !!state && !PRESET_INTERVALS.has(state.interval);
  dom.intervalBtns.forEach(btn => {
    if (btn.dataset.value === 'custom') {
      btn.classList.toggle('selected', isCustom);
    } else {
      const val = parseInt(btn.dataset.value, 10);
      btn.classList.toggle('selected', !isCustom && val === selectedInterval);
    }
    btn.disabled = hasConfig;
  });
  if (isCustom) {
    setCustomInputFromSeconds(state.interval);
    dom.customIntervalRow.classList.remove('hidden');
  } else if (!hasConfig) {
    // keep custom row visible if user had it open before
    const customBtn = document.querySelector('.interval-btn[data-value="custom"]');
    dom.customIntervalRow.classList.toggle('hidden', !(customBtn && customBtn.classList.contains('selected')));
  }
  dom.customIntervalValue.disabled = hasConfig;
  dom.customIntervalUnit.disabled = hasConfig;

  // Cache bypass toggle
  dom.bypassCache.checked = state ? state.bypassCache : dom.bypassCache.checked;
  dom.bypassCacheRow.style.pointerEvents = hasConfig ? 'none' : '';
  dom.bypassCacheRow.style.opacity = hasConfig ? '0.5' : '';

  // Lock URL toggle
  dom.lockUrl.checked = state ? state.lockUrl !== false : dom.lockUrl.checked;
  dom.lockUrlRow.style.pointerEvents = hasConfig ? 'none' : '';
  dom.lockUrlRow.style.opacity = hasConfig ? '0.5' : '';

  // Random jitter toggle
  dom.jitter.checked = state ? state.jitter === true : dom.jitter.checked;
  dom.jitterRow.style.pointerEvents = hasConfig ? 'none' : '';
  dom.jitterRow.style.opacity = hasConfig ? '0.5' : '';

  // Limit toggle
  if (hasConfig) {
    dom.limitToggle.checked = hasLimit;
    dom.limitCount.value = hasLimit ? state.maxReloads : dom.limitCount.value;
    dom.limitCount.classList.toggle('hidden', !hasLimit);
    dom.limitRow.style.pointerEvents = 'none';
    dom.limitRow.style.opacity = '0.5';
  } else {
    dom.limitRow.style.pointerEvents = '';
    dom.limitRow.style.opacity = '';
  }
  updateLimitDesc();

  // Time window
  const hasWindow = !!state && typeof state.windowStart === 'number';
  if (hasConfig) {
    dom.windowToggle.checked = hasWindow;
    if (hasWindow) {
      dom.windowStart.value = minsToTimeValue(state.windowStart);
      dom.windowEnd.value   = minsToTimeValue(state.windowEnd);
      dom.timeWindowRow.classList.remove('hidden');
    } else {
      dom.timeWindowRow.classList.add('hidden');
    }
    dom.windowRow.style.pointerEvents = 'none';
    dom.windowRow.style.opacity = '0.5';
    dom.windowStart.disabled = true;
    dom.windowEnd.disabled   = true;
  } else {
    dom.windowRow.style.pointerEvents = '';
    dom.windowRow.style.opacity = '';
    dom.windowStart.disabled = false;
    dom.windowEnd.disabled   = false;
  }
  updateWindowDesc();

  // Action button (Start / Pause / Resume)
  if (isActive) {
    dom.actionBtn.textContent = 'Pause';
    dom.actionBtn.classList.remove('stop');
    dom.actionBtn.classList.add('pause');
  } else if (isPaused) {
    dom.actionBtn.textContent = 'Resume';
    dom.actionBtn.classList.remove('stop', 'pause');
  } else {
    dom.actionBtn.textContent = 'Start';
    dom.actionBtn.classList.remove('stop', 'pause');
  }

  // Stop button — only visible when a config exists
  dom.stopBtn.classList.toggle('hidden', !hasConfig);

  // Countdown + reload progress
  if (isActive) {
    dom.countdown.classList.remove('hidden');
    if (isSleeping) {
      const resumeTime = formatTimeDisplay(minsToTimeValue(state.windowStart));
      setCountdownMessage('Active hours sleeping \u2014 resumes at ', resumeTime);
    } else {
      setCountdownMessage('Next reload in ', '—');
    }
    startCountdown();
    if (hasLimit) {
      dom.reloadCountCurrent.textContent = state.reloadCount || 0;
      dom.reloadCountMax.textContent = state.maxReloads;
      dom.reloadProgress.classList.remove('hidden');
    } else {
      dom.reloadProgress.classList.add('hidden');
    }
  } else if (isPaused && typeof state.remainingSeconds === 'number') {
    dom.countdown.classList.remove('hidden');
    stopCountdown();
    setCountdownMessage('Paused \u2014 ', formatSeconds(state.remainingSeconds), ' remaining');
    if (hasLimit) {
      dom.reloadCountCurrent.textContent = state.reloadCount || 0;
      dom.reloadCountMax.textContent = state.maxReloads;
      dom.reloadProgress.classList.remove('hidden');
    } else {
      dom.reloadProgress.classList.add('hidden');
    }
  } else {
    dom.countdown.classList.add('hidden');
    stopCountdown();
  }
}

function setCountdownMessage(prefix, value, suffix = '') {
  if (dom.countdownPrefix) dom.countdownPrefix.textContent = prefix;
  if (dom.countdownValue) dom.countdownValue.textContent = value;
  if (dom.countdownSuffix) dom.countdownSuffix.textContent = suffix;
}

// ── Countdown ──────────────────────────────────────────────────────────────

async function startCountdown() {
  stopCountdown();
  const alarm = await getAlarm();
  if (alarm && typeof alarm.scheduledTime === 'number' && alarm.scheduledTime > Date.now()) {
    cachedTargetEpoch = alarm.scheduledTime;
  } else {
    cachedTargetEpoch = null;
  }
  await updateCountdown();
  countdownTimer = setInterval(updateCountdown, 1000);
}

async function updateCountdown() {
  const state = cachedTabState;
  if (!state || state.paused) {
    if (dom.countdownValue) dom.countdownValue.textContent = '—';
    return;
  }
  if (typeof state.windowStart === 'number' && typeof state.windowEnd === 'number') {
    const inside = isWithinWindow(state.windowStart, state.windowEnd);
    const labelIsSleeping = dom.statusBadge.classList.contains('sleeping');
    if (inside === labelIsSleeping) {
      // Window status changed (crossed into or out of active hours)
      await refreshUI();
      return;
    }
    if (!inside) {
      const resumeTime = formatTimeDisplay(minsToTimeValue(state.windowStart));
      setCountdownMessage('Active hours sleeping \u2014 resumes at ', resumeTime);
      return; // Keep showing sleeping text without overwriting with alarm remaining
    }
  }

  // If target epoch is not yet cached or current time has reached/passed it, query alarms API once
  if (!cachedTargetEpoch || Date.now() >= cachedTargetEpoch) {
    const alarm = await getAlarm();
    if (alarm && typeof alarm.scheduledTime === 'number' && alarm.scheduledTime > Date.now()) {
      cachedTargetEpoch = alarm.scheduledTime;
    } else {
      // Alarm may be currently reloading or rescheduling (e.g. jitter one-shot alarm)
      if (cachedTargetEpoch && Date.now() - cachedTargetEpoch < 5000) {
        if (dom.countdownValue) dom.countdownValue.textContent = '0s';
        return;
      }
      cachedTargetEpoch = null;
      if (dom.countdownValue) dom.countdownValue.textContent = '—';
      return;
    }
  }

  const remaining = Math.max(0, Math.ceil((cachedTargetEpoch - Date.now()) / 1000));
  if (dom.countdownPrefix && (dom.countdownPrefix.textContent !== 'Next reload in ' || dom.countdownSuffix.textContent !== '')) {
    setCountdownMessage('Next reload in ', formatSeconds(remaining));
  } else if (dom.countdownValue) {
    dom.countdownValue.textContent = formatSeconds(remaining);
  }
}

function stopCountdown() {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  cachedTargetEpoch = null;
}

function formatSeconds(total) {
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${total}s`;
}

// ── Helpers ────────────────────────────────────────────────────────────────

function updateWindowDesc() {
  if (dom.windowToggle.checked) {
    const startStr = formatTimeDisplay(dom.windowStart.value);
    const endStr   = formatTimeDisplay(dom.windowEnd.value);
    dom.windowDesc.textContent = `${startStr} – ${endStr}`;
  } else {
    dom.windowDesc.textContent = 'All day';
  }
}

function formatTimeDisplay(timeStr) {
  if (!timeStr) return '—';
  const [hStr, mStr] = timeStr.split(':');
  const h    = parseInt(hStr, 10);
  const m    = parseInt(mStr, 10);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12  = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

function minsToTimeValue(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function timeValueToMins(timeStr) {
  if (!timeStr) return null;
  const [hStr, mStr] = timeStr.split(':');
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  const total = h * 60 + m;
  return (total >= 0 && total <= 1439) ? total : null;
}

function updateLimitDesc() {
  if (dom.limitToggle.checked) {
    const n = parseInt(dom.limitCount.value, 10);
    dom.limitDesc.textContent = `Stop after ${Number.isInteger(n) && n > 0 ? n : 10} reloads`;
  } else {
    dom.limitDesc.textContent = 'Unlimited reloads';
  }
}

function updateCustomIntervalValidation() {
  const customBtn = document.querySelector('.interval-btn[data-value="custom"]');
  if (!customBtn || !customBtn.classList.contains('selected')) return;

  const unit = parseInt(dom.customIntervalUnit.value, 10);
  if (unit === 3600) {
    dom.customIntervalValue.min = '1';
    dom.customIntervalValue.max = '24';
  } else if (unit === 60) {
    dom.customIntervalValue.min = '1';
    dom.customIntervalValue.max = '1440';
  } else {
    dom.customIntervalValue.min = '60';
    dom.customIntervalValue.max = '86400';
  }

  const raw = parseFloat(dom.customIntervalValue.value);
  const seconds = (!isFinite(raw) || raw <= 0 || ![1, 60, 3600].includes(unit)) ? null : Math.round(raw * unit);

  let errorMsg = '';
  if (seconds === null || seconds < MIN_INTERVAL) {
    errorMsg = 'Minimum interval is 1 minute (60 seconds)';
  } else if (seconds > MAX_INTERVAL) {
    errorMsg = 'Maximum interval is 24 hours';
  }

  const isInvalid = errorMsg !== '';
  if (isInvalid) {
    dom.customIntervalError.textContent = errorMsg;
  }
  dom.customIntervalValue.classList.toggle('invalid', isInvalid);
  dom.customIntervalError.classList.toggle('visible', isInvalid);
  dom.actionBtn.disabled = isInvalid;
}

function getSelectedInterval() {
  const btn = document.querySelector('.interval-btn.selected');
  if (!btn) return 120;
  if (btn.dataset.value === 'custom') {
    const raw = parseFloat(dom.customIntervalValue.value);
    const unit = parseInt(dom.customIntervalUnit.value, 10);
    if (!isFinite(raw) || raw <= 0) return null;
    if (![1, 60, 3600].includes(unit)) return null;
    const seconds = Math.round(raw * unit);
    return isValidInterval(seconds) ? seconds : null;
  }
  const val = parseInt(btn.dataset.value, 10);
  return PRESET_INTERVALS.has(val) ? val : 120;
}

function setCustomInputFromSeconds(seconds) {
  if (seconds % 3600 === 0) {
    dom.customIntervalValue.value = seconds / 3600;
    dom.customIntervalUnit.value = '3600';
  } else if (seconds % 60 === 0) {
    dom.customIntervalValue.value = seconds / 60;
    dom.customIntervalUnit.value = '60';
  } else {
    dom.customIntervalValue.value = seconds;
    dom.customIntervalUnit.value = '1';
  }
}

// ── Event listeners ────────────────────────────────────────────────────────

document.getElementById('interval-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.interval-btn');
  if (!btn || btn.disabled) return;
  dom.intervalBtns.forEach(b => b.classList.remove('selected'));
  btn.classList.add('selected');
  dom.customIntervalRow.classList.toggle('hidden', btn.dataset.value !== 'custom');
  // Clear any error when switching away from custom
  if (btn.dataset.value !== 'custom') {
    dom.customIntervalValue.classList.remove('invalid');
    dom.customIntervalError.classList.remove('visible');
    dom.actionBtn.disabled = false;
  } else {
    updateCustomIntervalValidation();
  }
});

dom.limitToggle.addEventListener('change', () => {
  dom.limitCount.classList.toggle('hidden', !dom.limitToggle.checked);
  updateLimitDesc();
});

dom.limitCount.addEventListener('input', updateLimitDesc);

dom.windowToggle.addEventListener('change', () => {
  dom.timeWindowRow.classList.toggle('hidden', !dom.windowToggle.checked);
  updateWindowDesc();
});

dom.windowStart.addEventListener('change', updateWindowDesc);
dom.windowEnd.addEventListener('change', updateWindowDesc);

dom.customIntervalValue.addEventListener('input', updateCustomIntervalValidation);
dom.customIntervalUnit.addEventListener('change', updateCustomIntervalValidation);

document.getElementById('action-btn').addEventListener('click', async () => {
  if (dom.actionBtn.disabled || currentTabId === null || isRestrictedUrl(currentTabUrl)) return;
  dom.actionBtn.disabled = true;

  try {
    const state = await getTabState();
    const isActive = !!state && !state.paused;
    const isPaused = !!state && state.paused === true;

    if (isActive) {
      // Pause: calculate remaining seconds, kill the alarm, persist remainingSeconds & paused flag
      const isSleeping = typeof state.windowStart === 'number' && typeof state.windowEnd === 'number' && !isWithinWindow(state.windowStart, state.windowEnd);
      let remainingSeconds = state.interval;
      if (!isSleeping) {
        const alarm = await getAlarm();
        if (alarm && typeof alarm.scheduledTime === 'number') {
          remainingSeconds = Math.max(1, Math.ceil((alarm.scheduledTime - Date.now()) / 1000));
        }
      }
      await chrome.alarms.clear(`reload_${currentTabId}`);
      const pausedState = {
        interval: state.interval,
        bypassCache: state.bypassCache,
        paused: true,
        remainingSeconds,
      };
      if (state.url) {
        pausedState.url = state.url;
      }
      if (state.lockUrl !== undefined) {
        pausedState.lockUrl = state.lockUrl;
      }
      if (state.jitter !== undefined) {
        pausedState.jitter = state.jitter;
      }
      if (typeof state.maxReloads === 'number') {
        pausedState.maxReloads = state.maxReloads;
        pausedState.reloadCount = state.reloadCount || 0;
      }
      if (typeof state.windowStart === 'number') {
        pausedState.windowStart = state.windowStart;
        pausedState.windowEnd   = state.windowEnd;
      }
      await chrome.storage.local.set({ [`tab_${currentTabId}`]: pausedState });
      await setBadgePaused(currentTabId);
    } else if (isPaused) {
      // Resume: re-create alarm using remainingSeconds for initial delay, drop the paused flag
      const resumedState = { interval: state.interval, bypassCache: state.bypassCache };
      if (state.url) {
        resumedState.url = state.url;
      }
      if (state.lockUrl !== undefined) {
        resumedState.lockUrl = state.lockUrl;
      }
      if (state.jitter !== undefined) {
        resumedState.jitter = state.jitter;
      }
      if (typeof state.maxReloads === 'number') {
        resumedState.maxReloads = state.maxReloads;
        resumedState.reloadCount = state.reloadCount || 0;
      }
      if (typeof state.windowStart === 'number') {
        resumedState.windowStart = state.windowStart;
        resumedState.windowEnd   = state.windowEnd;
      }
      await chrome.storage.local.set({ [`tab_${currentTabId}`]: resumedState });
      await chrome.alarms.clear(`reload_${currentTabId}`);
      const isSleepingResume = typeof resumedState.windowStart === 'number' && typeof resumedState.windowEnd === 'number' && !isWithinWindow(resumedState.windowStart, resumedState.windowEnd);
      if (isSleepingResume) {
        chrome.alarms.create(`reload_${currentTabId}`, {
          delayInMinutes: getMinutesUntilWindowStart(resumedState.windowStart)
        });
        await setBadgeSleeping(currentTabId, resumedState.windowStart);
      } else {
        const delaySeconds = (typeof state.remainingSeconds === 'number' && state.remainingSeconds > 0)
          ? state.remainingSeconds
          : state.interval;
        if (resumedState.jitter) {
          chrome.alarms.create(`reload_${currentTabId}`, {
            delayInMinutes: delaySeconds / 60
          });
        } else {
          chrome.alarms.create(`reload_${currentTabId}`, {
            delayInMinutes: delaySeconds / 60,
            periodInMinutes: state.interval / 60
          });
        }
        await setBadgeOn(currentTabId, resumedState.interval, resumedState.jitter);
      }
    } else {
      // Start
      const interval = getSelectedInterval();
      if (!isValidInterval(interval)) return;
      const bypassCache = dom.bypassCache.checked === true;
      const lockUrl = dom.lockUrl.checked === true;
      const jitter = dom.jitter.checked === true;
      const newState = { interval, bypassCache, lockUrl, jitter };
      if (currentTabUrl) {
        newState.url = currentTabUrl;
      }
      if (dom.limitToggle.checked) {
        const raw = parseInt(dom.limitCount.value, 10);
        const maxReloads = (Number.isInteger(raw) && raw >= 1 && raw <= 999) ? raw : 10;
        newState.maxReloads = maxReloads;
        newState.reloadCount = 0;
      }
      if (dom.windowToggle.checked) {
        const start = timeValueToMins(dom.windowStart.value);
        const end   = timeValueToMins(dom.windowEnd.value);
        if (start !== null && end !== null) {
          newState.windowStart = start;
          newState.windowEnd   = end;
        }
      }
      await chrome.storage.local.set({ [`tab_${currentTabId}`]: newState });
      await chrome.alarms.clear(`reload_${currentTabId}`);
      const isSleepingStart = typeof newState.windowStart === 'number' && typeof newState.windowEnd === 'number' && !isWithinWindow(newState.windowStart, newState.windowEnd);
      if (isSleepingStart) {
        chrome.alarms.create(`reload_${currentTabId}`, {
          delayInMinutes: getMinutesUntilWindowStart(newState.windowStart)
        });
        await setBadgeSleeping(currentTabId, newState.windowStart);
      } else {
        const initialDelay = jitter ? getRandomJitterInterval(interval) : interval;
        if (jitter) {
          chrome.alarms.create(`reload_${currentTabId}`, {
            delayInMinutes: initialDelay / 60
          });
        } else {
          chrome.alarms.create(`reload_${currentTabId}`, {
            delayInMinutes: initialDelay / 60,
            periodInMinutes: interval / 60
          });
        }
        await setBadgeOn(currentTabId, newState.interval, newState.jitter);
      }
    }
  } finally {
    dom.actionBtn.disabled = false;
  }
});

document.getElementById('stop-btn').addEventListener('click', async () => {
  if (dom.stopBtn.disabled || currentTabId === null) return;
  dom.stopBtn.disabled = true;

  try {
    await chrome.storage.local.remove(`tab_${currentTabId}`);
    await chrome.alarms.clear(`reload_${currentTabId}`);
    await clearBadge(currentTabId);
  } finally {
    dom.stopBtn.disabled = false;
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && currentTabId !== null && changes[`tab_${currentTabId}`]) {
    refreshUI();
  }
});

// ── Boot ───────────────────────────────────────────────────────────────────

init();
