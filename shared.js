// Shared constants and helpers used by both the service worker and popup.

export const MIN_INTERVAL = 60;
export const MAX_INTERVAL = 86400;
export const BADGE_COLOR = '#22c55e';
export const BADGE_PAUSE_COLOR = '#f59e0b';
export const BADGE_SLEEP_COLOR = '#64748b';

export function isValidInterval(n) {
  return Number.isInteger(n) && n >= MIN_INTERVAL && n <= MAX_INTERVAL;
}

export function formatInterval(seconds) {
  if (typeof seconds !== 'number' || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  if (s > 0) parts.push(`${s}s`);
  return parts.join(' ') || `${seconds}s`;
}

export function formatMinsTime(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

export function getRandomJitterInterval(interval) {
  const minFactor = 0.85;
  const maxFactor = 1.15;
  const factor = minFactor + Math.random() * (maxFactor - minFactor);
  const jittered = Math.round(interval * factor);
  return Math.max(MIN_INTERVAL, Math.min(MAX_INTERVAL, jittered));
}

export function isValidWindowMinutes(n) {
  return Number.isInteger(n) && n >= 0 && n <= 1439;
}

export function isWithinWindow(windowStart, windowEnd) {
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  if (windowStart <= windowEnd) {
    return current >= windowStart && current <= windowEnd;
  }
  // Overnight window (e.g. 22:00 – 06:00)
  return current >= windowStart || current <= windowEnd;
}

export function getMinutesUntilWindowStart(windowStart) {
  const now = new Date();
  const current = now.getHours() * 60 + now.getMinutes();
  const diff = ((windowStart - current) % 1440 + 1440) % 1440;
  return Math.max(1, diff);
}

export function isRestrictedUrl(url) {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (trimmed === '' || trimmed === 'about:blank') return true;

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (['chrome:', 'chrome-extension:', 'chrome-untrusted:', 'edge:', 'moz-extension:', 'resource:', 'blob:', 'devtools:', 'about:', 'view-source:', 'data:', 'javascript:'].includes(protocol)) {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'chromewebstore.google.com' || host === 'addons.mozilla.org' || host === 'microsoftedge.microsoft.com') {
      return true;
    }
    if (host === 'chrome.google.com' && parsed.pathname.toLowerCase().startsWith('/webstore')) {
      return true;
    }
    return false;
  } catch (_) {
    const lower = trimmed.toLowerCase();
    return (
      lower.startsWith('chrome://') ||
      lower.startsWith('chrome-extension://') ||
      lower.startsWith('chrome-untrusted://') ||
      lower.startsWith('edge://') ||
      lower.startsWith('moz-extension://') ||
      lower.startsWith('resource://') ||
      lower.startsWith('blob:') ||
      lower.startsWith('devtools://') ||
      lower.startsWith('about:') ||
      lower.startsWith('view-source:') ||
      lower.startsWith('data:') ||
      lower.startsWith('javascript:')
    );
  }
}

export function setBadgeOn(tabId, interval, jitter) {
  let title = 'Page Reload: Active';
  if (interval) {
    const jitterStr = jitter ? ' ±15%' : '';
    title = `Page Reload: Active (${formatInterval(interval)}${jitterStr})`;
  }
  return Promise.all([
    chrome.action.setBadgeText({ text: 'ON', tabId }),
    chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR, tabId }),
    chrome.action.setTitle({ title, tabId }),
  ]);
}

export function setBadgePaused(tabId) {
  return Promise.all([
    chrome.action.setBadgeText({ text: '||', tabId }),
    chrome.action.setBadgeBackgroundColor({ color: BADGE_PAUSE_COLOR, tabId }),
    chrome.action.setTitle({ title: 'Page Reload: Paused', tabId }),
  ]);
}

export function setBadgeSleeping(tabId, windowStart) {
  const timeStr = typeof windowStart === 'number' ? formatMinsTime(windowStart) : '';
  const title = timeStr ? `Page Reload: Sleeping (resumes at ${timeStr})` : 'Page Reload: Sleeping';
  return Promise.all([
    chrome.action.setBadgeText({ text: 'Zzz', tabId }),
    chrome.action.setBadgeBackgroundColor({ color: BADGE_SLEEP_COLOR, tabId }),
    chrome.action.setTitle({ title, tabId }),
  ]);
}

export function clearBadge(tabId) {
  return Promise.all([
    chrome.action.setBadgeText({ text: '', tabId }),
    chrome.action.setTitle({ title: null, tabId }),
  ]);
}
