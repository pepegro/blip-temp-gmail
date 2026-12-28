'use client';

import { useEffect } from 'react';

function loadClassicScript(src, key) {
  return new Promise((resolve) => {
    const existing = document.querySelector(`script[data-blip="${key}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') resolve();
      else {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => resolve(), { once: true });
      }
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.blip = key;
    script.addEventListener('load', () => {
      script.dataset.loaded = '1';
      resolve();
    }, { once: true });
    script.addEventListener('error', () => resolve(), { once: true });
    document.head.appendChild(script);
  });
}

function loadModuleScript(src, key) {
  const existing = document.querySelector(`script[data-blip="${key}"]`);
  if (existing) return;
  const script = document.createElement('script');
  script.type = 'module';
  script.src = src;
  script.dataset.blip = key;
  document.body.appendChild(script);
}

export default function ClientBoot() {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadClassicScript('/vendor/purify.min.js', 'purify');
      if (cancelled) return;
      loadModuleScript('/web/main.js', 'main');
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
