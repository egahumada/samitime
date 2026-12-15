let deferredPrompt = null;

export function detectInstallContext() {
  if (typeof window === 'undefined') {
    return { isStandalone: false, isIOS: false, canInstall: false };
  }
  const ua = window.navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator.standalone === true;

  return {
    isIOS,
    isStandalone,
    canInstall: Boolean(deferredPrompt) && !isStandalone,
  };
}

export function initPwa({ onStateChange } = {}) {
  if (typeof window === 'undefined') return;

  const emit = (extra = {}) => {
    onStateChange?.({
      ...detectInstallContext(),
      ...extra,
    });
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    emit();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    emit({ isStandalone: true, canInstall: false });
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(() => emit({ swRegistered: true }))
      .catch(() => emit({ swRegistered: false }));
  } else {
    emit({ swRegistered: false });
  }
}

export async function promptPwaInstall() {
  if (!deferredPrompt) return { outcome: 'unavailable' };
  deferredPrompt.prompt();
  const choice = await deferredPrompt.userChoice;
  if (choice?.outcome === 'accepted') {
    deferredPrompt = null;
  }
  return choice || { outcome: 'dismissed' };
}
