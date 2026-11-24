// Reports to Rust that the user put the caret in a login field, so Astral can
// offer the saved logins of the site in its own window (#116). Same world and
// same rules as capture.js: a handler registered on this world only, main
// frame only, idempotent. It posts one word and never gets an answer, so the
// page cannot learn whether anything was offered or whether logins exist.
//
// `focus` only follows a real gesture: a trusted press on the field (or its
// label), or a trusted Tab, just before the field got focus. A script's
// `focus()` gets no `focus` report on its own. Rust re-checks the focused
// field from this world and rate-limits the signals.
(() => {
  const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.astralPasswordsFocus;
  if (!handler || window !== window.top || globalThis.__astralPwFocus) return;
  Object.defineProperty(globalThis, '__astralPwFocus', { value: true, enumerable: false });
  const GESTURE_MS = 1000;
  const now = Date.now;
  const labelControl = Object.getOwnPropertyDescriptor(HTMLLabelElement.prototype, 'control').get;
  let press = { el: null, at: 0 };
  let tabAt = 0;
  // The field a `focus` was reported for, and whether typing already closed it.
  let current = null;
  let typed = false;
  const post = (k) => handler.postMessage(k);
  const report = (el) => {
    if (!AP.usableLoginField(el)) return;
    current = el;
    typed = false;
    post('focus');
  };
  const pressedOn = (el) => {
    if (now() - press.at >= GESTURE_MS || !press.el) return false;
    if (press.el === el) return true;
    return press.el instanceof HTMLLabelElement && labelControl.call(press.el) === el;
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    press = { el: e.target, at: now() };
    // A press on the field that already has focus opens the list again.
    if (e.target === document.activeElement && document.hasFocus()) report(e.target);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.key === 'Tab') {
      tabAt = now();
      return;
    }
    if (e.target !== current) return;
    if (e.key === 'Escape') post('dismiss');
    else if (e.key === 'ArrowDown' && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) post('down');
  }, true);
  document.addEventListener('focusin', (e) => {
    if (!e.isTrusted) return;
    const el = e.target;
    if (pressedOn(el) || now() - tabAt < GESTURE_MS) report(el);
  }, true);
  // `blur` (capture) also fires when the whole webview loses focus, which is
  // what happens when the user clicks the list in Astral's window: the UI
  // tells that apart.
  document.addEventListener('blur', (e) => {
    if (e.target === current && current !== null) {
      current = null;
      post('blur');
    }
  }, true);
  document.addEventListener('input', (e) => {
    if (e.isTrusted && e.target === current && !typed) {
      typed = true;
      post('dismiss');
    }
  }, true);
})();
