// Shared helpers of the password manager's page scripts. They run only in the
// password manager's own content world (`engine::PASSWORDS_WORLD`), where no
// agent tool runs code, and the page's scripts cannot see anything defined
// here. The natives are captured once, defensively, the first time this runs
// (at document start, by the capture user script, before anything else could
// have touched them) and reused by every later script in this world.
const AP = (() => {
  const g = globalThis;
  if (g.__astralPw) return g.__astralPw;
  const valueSet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const rectsOf = Element.prototype.getClientRects;
  const boxOf = Element.prototype.getBoundingClientRect;
  const styleOf = g.getComputedStyle.bind(g);
  const NativeEvent = g.Event;
  const stringify = JSON.stringify;
  const attrOf = Element.prototype.getAttribute;
  const ap = {
    stringify,
    // Present in the layout: has boxes and is not hidden.
    visible(el) {
      if (!el || !el.isConnected || rectsOf.call(el).length === 0) return false;
      const s = styleOf(el);
      return s.visibility !== 'hidden' && s.display !== 'none';
    },
    // Fit to fill: a non-empty box that overlaps the viewport, fully opaque
    // enough to be seen (itself and its ancestors), not hidden.
    onscreen(el) {
      if (!ap.visible(el)) return false;
      const r = boxOf.call(el);
      if (r.width <= 0 || r.height <= 0) return false;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= g.innerWidth || r.top >= g.innerHeight) return false;
      for (let n = el; n instanceof Element; n = n.parentElement) {
        if (Number(styleOf(n).opacity) === 0) return false;
      }
      return true;
    },
    isPassword(el) {
      return el instanceof HTMLInputElement && (attrOf.call(el, 'type') || '').toLowerCase() === 'password';
    },
    isUserField(el) {
      if (!(el instanceof HTMLInputElement)) return false;
      const t = (attrOf.call(el, 'type') || 'text').toLowerCase();
      return t === 'text' || t === 'email' || t === 'tel';
    },
    // A password field, or the username field of a visible password field
    // (the nearest text, email or tel input before it, in the same form).
    isLoginField(el) {
      if (ap.isPassword(el)) return true;
      if (!ap.isUserField(el)) return false;
      const scope = el.form ? el.form.elements : document.querySelectorAll('input');
      return Array.from(scope).some((p) => ap.isPassword(p) && ap.visible(p) && ap.usernameFor(p) === el);
    },
    // Fit to type into: a login field on screen, enabled and writable.
    usableLoginField(el) {
      return ap.isLoginField(el) && ap.onscreen(el) && !el.disabled && !el.readOnly;
    },
    inputsOf(pw) {
      const list = pw.form ? pw.form.elements : document.querySelectorAll('input');
      return Array.from(list).filter((e) => e instanceof HTMLInputElement);
    },
    // The nearest visible text, email or tel input before `pw` in the same form.
    usernameFor(pw) {
      const all = ap.inputsOf(pw);
      for (let i = all.indexOf(pw) - 1; i >= 0; i--) {
        if (ap.isUserField(all[i]) && ap.visible(all[i])) return all[i];
      }
      return null;
    },
    // Filled, visible password fields of a form (or of the page, for `null`).
    filled(form) {
      const list = form ? form.elements : document.querySelectorAll('input');
      return Array.from(list).filter((e) => ap.isPassword(e) && e.value !== '' && ap.visible(e));
    },
    // Sign-up and change-password forms end with the new password.
    pick(fields) {
      return fields.length ? fields[fields.length - 1] : null;
    },
    setValue(el, v) {
      valueSet.call(el, v);
      dispatch.call(el, new NativeEvent('input', { bubbles: true }));
      dispatch.call(el, new NativeEvent('change', { bubbles: true }));
    },
  };
  Object.freeze(ap);
  Object.defineProperty(g, '__astralPw', { value: ap, enumerable: false });
  return ap;
})();
