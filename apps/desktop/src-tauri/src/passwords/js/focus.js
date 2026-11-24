// Reports to Rust that the user put the caret in a login field, so Astral can
// offer the saved logins of the site in its own window (#116). Same world and
// same rules as capture.js: a handler registered on this world only, main
// frame only, idempotent. It posts one word and never gets an answer.
//
// `focus` only follows a real gesture, used once:
// * a trusted press on the field, or on a <label> of it that the user can see
//   and hit (`AP.seenAndHit`), in the second before the field got focus;
// * a trusted Tab (or Shift+Tab), when the field that got focus is the one
//   natively next (or previous) in tab order from where the Tab was pressed.
//   Pages with a positive `tabindex` are not modelled: no report there.
// A script's `focus()` on another field, even right after a Tab, is not
// reported. Rust re-checks the focused field from this world, rate-limits the
// signals, and a pick fills only the field recorded here
// (`__astralPwReported`, read by fill.js).
(() => {
  const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.astralPasswordsFocus;
  if (!handler || window !== window.top || globalThis.__astralPwFocus) return;
  Object.defineProperty(globalThis, '__astralPwFocus', { value: true, enumerable: false });
  const reported = { el: null, pw: false };
  Object.defineProperty(globalThis, '__astralPwReported', { value: reported, enumerable: false });
  const GESTURE_MS = 1000;
  const now = Date.now;
  const closestOf = Element.prototype.closest;
  const labelControl = Object.getOwnPropertyDescriptor(HTMLLabelElement.prototype, 'control').get;
  const attrOf = Element.prototype.getAttribute;
  const FOCUSABLE = 'a[href], area[href], button, input, select, textarea, iframe, summary, [tabindex], [contenteditable]';
  let press = { el: null, at: 0 };
  let tab = { from: null, back: false, at: 0 };
  // The field a `focus` was reported for, and whether typing already closed it.
  let current = null;
  let typed = false;
  const post = (k) => handler.postMessage(k);
  const forgetGestures = () => {
    press = { el: null, at: 0 };
    tab = { from: null, back: false, at: 0 };
  };
  const report = (el) => {
    forgetGestures(); // a gesture opens the list once
    if (!AP.usableLoginField(el)) return;
    current = el;
    reported.el = el;
    reported.pw = AP.isPassword(el); // a later type change is caught by fill.js
    typed = false;
    post('focus');
  };
  const pressedOn = (el) => {
    if (!press.el || now() - press.at >= GESTURE_MS) return false;
    if (press.el === el) return true;
    const label = press.el instanceof Element ? closestOf.call(press.el, 'label') : null;
    return !!label && labelControl.call(label) === el && AP.seenAndHit(label);
  };
  const tabIndexOf = (el) => {
    const raw = attrOf.call(el, 'tabindex');
    return raw === null ? 0 : Number.parseInt(raw, 10);
  };
  const tabbable = (el) =>
    !el.disabled && tabIndexOf(el) >= 0 && !(el instanceof HTMLInputElement && (attrOf.call(el, 'type') || '').toLowerCase() === 'hidden') && AP.visible(el);
  // The element natively next (or previous) in tab order from `from`, or null
  // when it cannot be told (a positive tabindex somewhere).
  const nextInTabOrder = (from, back) => {
    const all = Array.from(document.querySelectorAll(FOCUSABLE)).filter(tabbable);
    if (all.some((e) => tabIndexOf(e) > 0)) return null;
    const i = all.indexOf(from);
    if (i < 0) return back ? all[all.length - 1] || null : all[0] || null;
    return all[back ? i - 1 : i + 1] || null;
  };
  const tabbedTo = (el) => !!tab.at && now() - tab.at < GESTURE_MS && nextInTabOrder(tab.from, tab.back) === el;
  document.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    press = { el: e.target, at: now() };
    // A press on the field that already has focus opens the list again.
    if (e.target === document.activeElement && document.hasFocus()) report(e.target);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    if (e.key === 'Tab') {
      tab = { from: e.target, back: e.shiftKey, at: now() };
      return;
    }
    if (e.target !== current) return;
    if (e.key === 'Escape') post('dismiss');
    else if (e.key === 'ArrowDown' && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) post('down');
  }, true);
  document.addEventListener('focusin', (e) => {
    if (!e.isTrusted) return;
    const el = e.target;
    if (pressedOn(el) || tabbedTo(el)) report(el);
  }, true);
  // `blur` (capture) also fires when the whole webview loses focus, which is
  // what happens when the user clicks the list in Astral's window: the UI
  // tells that apart. A press seen so far is spent, so the focus that comes
  // back after a pick or Escape does not reopen the list. A Tab is kept: it is
  // what moves the focus on right now (it fires before this blur).
  document.addEventListener('blur', (e) => {
    if (e.target === current && current !== null) {
      current = null;
      press = { el: null, at: 0 };
      post('blur');
    }
  }, true);
  window.addEventListener('blur', (e) => {
    if (e.target === window) forgetGestures();
  }, true);
  document.addEventListener('input', (e) => {
    if (e.isTrusted && e.target === current && !typed) {
      typed = true;
      post('dismiss');
    }
  }, true);
})();
