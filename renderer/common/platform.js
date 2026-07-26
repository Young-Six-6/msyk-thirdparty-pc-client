(function initMsykPlatform(root) {
  'use strict';

  function normalizeDeviceType(value) {
    const type = String(value || '').trim().toLowerCase();
    if (['phone', 'mobile', 'handset'].includes(type)) return 'phone';
    if (['tablet', 'pad', 'ipad'].includes(type)) return 'tablet';
    if (['desktop', 'pc', 'electron'].includes(type)) return 'desktop';
    return '';
  }

  function detectDeviceType() {
    const nativeApi = root.MSYK_NATIVE_API || null;
    const explicit = normalizeDeviceType(
      root.MSYK_DEVICE_TYPE || root.MSYK_NATIVE_DEVICE?.type || nativeApi?.deviceType
    );
    if (explicit) return explicit;

    const nav = root.navigator || {};
    const userAgent = String(nav.userAgent || '');
    const platform = String(nav.platform || '');

    if (/iPad/i.test(userAgent) || (platform === 'MacIntel' && Number(nav.maxTouchPoints) > 1)) {
      return 'tablet';
    }
    if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? 'phone' : 'tablet';
    if (/iPhone|iPod|Windows Phone|Mobile/i.test(userAgent)) return 'phone';
    return 'desktop';
  }

  function createParentApiProxy() {
    const pending = new Map();
    let sequence = 0;

    root.addEventListener('message', (event) => {
      if (event.source !== root.parent || event.data?.type !== 'msyk:api-response') return;
      const entry = pending.get(event.data.id);
      if (!entry) return;
      clearTimeout(entry.timeout);
      pending.delete(event.data.id);
      entry.resolve(event.data.result);
    });

    return new Proxy({}, {
      get: (target, method) => {
        if (method === 'then' || typeof method !== 'string') return undefined;
        return (...args) => new Promise((resolve) => {
          const id = `${Date.now()}-${++sequence}`;
          const timeout = setTimeout(() => {
            pending.delete(id);
            resolve({ code: 500, msg: `页面 API 超时: ${method}` });
          }, 90000);
          pending.set(id, { resolve, timeout });
          root.parent.postMessage({
            type: 'msyk:api-request',
            id,
            method,
            args,
          }, '*');
        });
      },
    });
  }

  const deviceType = detectDeviceType();
  const nativeApi = root.MSYK_NATIVE_API || null;
  const electronApi = root.electronAPI || null;
  const embeddedPrimary = root.parent !== root
    && root.PrimaryPageTransition?.embedded === true;
  const parentApi = embeddedPrimary ? createParentApiProxy() : null;
  const isMobileDevice = deviceType === 'phone' || deviceType === 'tablet';

  // A native shell injects MSYK_NATIVE_API with the same Promise-based contract as preload.
  // Viewport size is deliberately not used here; responsive CSS owns layout selection.
  const api = parentApi || (isMobileDevice
    ? (nativeApi || electronApi)
    : (electronApi || nativeApi));
  const runtime = parentApi
    ? 'embedded'
    : (api === nativeApi && nativeApi ? 'native' : (electronApi ? 'electron' : 'web'));

  root.msykDevice = Object.freeze({
    type: deviceType,
    runtime,
    isMobile: isMobileDevice,
  });
  root.msykAPI = api;

  function installAndroidTouchFeedback() {
    const interactiveSelector = [
      'button:not([disabled])',
      '[role="button"]:not([aria-disabled="true"])',
      'a[href]',
      '.clickable',
    ].join(',');
    const activeRipples = new Map();

    const releaseRipple = (pointerId) => {
      const entry = activeRipples.get(pointerId);
      if (!entry) return;
      activeRipples.delete(pointerId);

      const release = () => {
        if (!entry.ripple.isConnected) return;
        entry.ripple.classList.add('released');
        setTimeout(() => {
          entry.ripple.remove();
          const hasRipple = Array.from(entry.control.children)
            .some((item) => item.classList.contains('md3-ripple'));
          if (hasRipple) return;
          entry.control.classList.remove('md3-ripple-host');
          if (entry.positionAdjusted && entry.control.style.position === 'relative') {
            entry.control.style.position = entry.previousInlinePosition;
          }
        }, 240);
      };
      const minimumVisibleTime = 160;
      const delay = Math.max(0, minimumVisibleTime - (performance.now() - entry.startedAt));
      setTimeout(release, delay);
    };

    document.documentElement.classList.add('md3-native-touch');
    document.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button > 0) return;

      const origin = event.target instanceof Element ? event.target : event.target?.parentElement;
      const control = origin?.closest?.(interactiveSelector);
      if (!control
        || control.matches('[disabled], [aria-disabled="true"]')
        || origin.closest('[disabled], [aria-disabled="true"]')
        || origin.closest('input, textarea, select, [contenteditable="true"]')
        || control.closest('.primary-tabbar, .tabbar')) return;

      const rect = control.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const radius = Math.max(
        Math.hypot(x, y),
        Math.hypot(rect.width - x, y),
        Math.hypot(x, rect.height - y),
        Math.hypot(rect.width - x, rect.height - y),
      );
      const ripple = document.createElement('span');
      ripple.className = 'md3-ripple';
      ripple.setAttribute('aria-hidden', 'true');
      ripple.style.left = `${x}px`;
      ripple.style.top = `${y}px`;
      ripple.style.setProperty('--md3-ripple-size', `${radius * 2}px`);

      const previousInlinePosition = control.style.position;
      const positionAdjusted = getComputedStyle(control).position === 'static';
      if (positionAdjusted) {
        control.style.position = 'relative';
      }
      control.classList.add('md3-ripple-host');
      control.appendChild(ripple);
      activeRipples.set(event.pointerId, {
        control,
        ripple,
        positionAdjusted,
        previousInlinePosition,
        startedAt: performance.now(),
      });
      requestAnimationFrame(() => {
        if (ripple.isConnected) ripple.classList.add('expanded');
      });
    }, { passive: true });

    document.addEventListener('pointerup', (event) => releaseRipple(event.pointerId), { passive: true });
    document.addEventListener('pointercancel', (event) => releaseRipple(event.pointerId), { passive: true });
    root.addEventListener('blur', () => {
      Array.from(activeRipples.keys()).forEach(releaseRipple);
    });
  }

  const isAndroidShell = isMobileDevice
    && (/MSYK-Android/i.test(String(root.navigator?.userAgent || ''))
      || Boolean(root.MSYK_ANDROID)
      || runtime === 'native');
  if (isAndroidShell) installAndroidTouchFeedback();
})(window);
