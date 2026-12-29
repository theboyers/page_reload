'use strict';

// Runs synchronously in <head> before the stylesheet paints to avoid a flash
// of the wrong colour scheme. Only localStorage is read here so the initial
// theme can be resolved without waiting for asynchronous extension APIs.
(function () {
  let theme = 'auto';
  try {
    const stored = localStorage.getItem('theme');
    if (stored === 'light' || stored === 'dark' || stored === 'auto') {
      theme = stored;
    }
  } catch (err) {
    // localStorage can be unavailable in some contexts; fall back to auto.
  }

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', theme === 'auto' ? 'light dark' : theme);
  }
})();
