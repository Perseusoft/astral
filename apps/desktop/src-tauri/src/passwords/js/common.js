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
  const hitAt = Document.prototype.elementFromPoint;
  const containsOf = Node.prototype.contains;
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
    // What the user can actually see and hit: an on-screen box of at least
    // 8x8, a cumulative opacity (itself times every ancestor) of at least 0.5,
    // and the element itself (or one of its descendants) on top at its centre.
    // Against a near-transparent field or label laid over the page, and a
    // field hidden under another element.
    seenAndHit(el) {
      if (!ap.onscreen(el)) return false;
      const r = boxOf.call(el);
      if (r.width < 8 || r.height < 8) return false;
      let opacity = 1;
      for (let n = el; n instanceof Element; n = n.parentElement) opacity *= Number(styleOf(n).opacity);
      if (!(opacity >= 0.5)) return false;
      const top = hitAt.call(document, r.left + r.width / 2, r.top + r.height / 2);
      return !!top && (top === el || containsOf.call(el, top));
    },
    // Fit to suggest logins for: a login field the user can see and hit,
    // enabled and writable.
    usableLoginField(el) {
      return ap.isLoginField(el) && !el.disabled && !el.readOnly && ap.seenAndHit(el);
    },
    // The origin a form posts to, from its own `action` attribute (not the
    // `action` property, which a field named "action" shadows), resolved
    // against the document's base. No action (or an empty one) posts to the
    // page itself. An action that does not parse, or has an opaque origin
    // (`javascript:`, `data:`), is `'null'`: never equal to a real origin.
    actionOrigin(form) {
      const raw = form ? attrOf.call(form, 'action') : null;
      if (raw === null || raw.trim() === '') return g.location.origin;
      try {
        return new g.URL(raw, document.baseURI).origin;
      } catch (_) {
        return 'null';
      }
    },
    // The field is marked as a place for a NEW password (sign-up, change).
    newPassword(el) {
      return (attrOf.call(el, 'autocomplete') || '').toLowerCase().split(/\s+/).includes('new-password');
    },
    // Why a login must not be filled into, or offered for, the password field
    // `pw`; '' when nothing speaks against it (#117): its form posts to another
    // origin, it asks for a new password, or it already holds a value.
    passwordVeto(pw) {
      if (ap.actionOrigin(pw.form) !== g.location.origin) return 'action';
      if (ap.newPassword(pw)) return 'newpw';
      if (pw.value !== '') return 'filled';
      return '';
    },
    // The visible password field `user` is the username of, if any.
    passwordOf(user) {
      const scope = user.form ? user.form.elements : document.querySelectorAll('input');
      return Array.from(scope).find((p) => ap.isPassword(p) && ap.visible(p) && ap.usernameFor(p) === user) || null;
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
