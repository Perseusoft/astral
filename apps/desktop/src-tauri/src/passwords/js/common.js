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
  // Getters and methods the page can shadow by naming an element (`<input
  // name=elements>` hides `form.elements`, `<img name=querySelectorAll>` hides
  // `document.querySelectorAll`): captured once, always called with `.call`.
  const elementsOf = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get;
  const activeOf = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement').get;
  const baseOf = Object.getOwnPropertyDescriptor(Node.prototype, 'baseURI').get;
  const queryAll = Document.prototype.querySelectorAll;
  const NativeURL = g.URL;
  const stripAscii = (t) => t.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
  const ap = {
    stringify,
    // Page-shadow-proof document and form access.
    qsa(sel) {
      return Array.from(queryAll.call(document, sel));
    },
    active() {
      return activeOf.call(document);
    },
    // The controls of a form, or every input of the page for `null`.
    scopeOf(form) {
      return form ? Array.from(elementsOf.call(form)) : ap.qsa('input');
    },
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
      const scope = ap.scopeOf(el.form);
      return scope.some((p) => ap.isPassword(p) && ap.visible(p) && ap.usernameFor(p) === el);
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
    // The origin a URL attribute (`action`, `formaction`) sends to, resolved
    // against the document's base. Only ASCII whitespace is stripped before the
    // empty test (a no-break space is a path character, not blank). Empty posts
    // to the page itself. An unparseable value, or an opaque origin
    // (`javascript:`, `data:`), is `'null'`: never equal to a real origin.
    originOfAttr(raw) {
      const t = stripAscii(raw);
      if (t === '') return g.location.origin;
      try {
        return new NativeURL(t, baseOf.call(document)).origin;
      } catch (_) {
        return 'null';
      }
    },
    // The origin a form posts to, from its own `action` attribute (not the
    // `action` property, which a field named "action" shadows).
    actionOrigin(form) {
      const raw = form ? attrOf.call(form, 'action') : null;
      return raw === null ? g.location.origin : ap.originOfAttr(raw);
    },
    // Buttons that can submit `form`, wherever they sit (a `form="id"` button
    // outside the form included): `<button>` of type submit (the default),
    // `<input type=submit|image>`. Image buttons are not in `form.elements`.
    submittersOf(form) {
      const list = ap.scopeOf(form).concat(ap.qsa('input[type=image]').filter((i) => i.form === form));
      return list.filter((c) => {
        const t = (attrOf.call(c, 'type') || '').toLowerCase();
        if (c instanceof HTMLButtonElement) return t !== 'button' && t !== 'reset';
        return c instanceof HTMLInputElement && (t === 'submit' || t === 'image');
      });
    },
    // The field is marked as a place for a NEW password (sign-up, change).
    newPassword(el) {
      return (attrOf.call(el, 'autocomplete') || '').toLowerCase().split(/\s+/).includes('new-password');
    },
    // Why a login must not be filled into, or offered for, the password field
    // `pw`; '' when nothing speaks against it (#117): its form posts to another
    // origin, it asks for a new password, or it already holds a value.
    passwordVeto(pw) {
      const form = pw.form;
      if (ap.actionOrigin(form) !== g.location.origin) return 'action';
      // A password in the address (GET) is refused when the page says so; a form
      // with no `method` (a script-driven sign-in) is left alone.
      if (form && (attrOf.call(form, 'method') || '').toLowerCase() === 'get') return 'method';
      if (form) {
        for (const b of ap.submittersOf(form)) {
          const fa = attrOf.call(b, 'formaction');
          if (fa !== null && ap.originOfAttr(fa) !== g.location.origin) return 'action';
          if ((attrOf.call(b, 'formmethod') || '').toLowerCase() === 'get') return 'method';
        }
      }
      if (ap.newPassword(pw)) return 'newpw';
      if (pw.value !== '') return 'filled';
      return '';
    },
    // The visible password field `user` is the username of, if any.
    passwordOf(user) {
      return ap.scopeOf(user.form).find((p) => ap.isPassword(p) && ap.visible(p) && ap.usernameFor(p) === user) || null;
    },
    inputsOf(pw) {
      return ap.scopeOf(pw.form).filter((e) => e instanceof HTMLInputElement);
    },
    // The nearest visible text, email or tel input before `pw` in the same form.
    usernameFor(pw) {
      const all = ap.inputsOf(pw);
      for (let i = all.indexOf(pw) - 1; i >= 0; i--) {
        if (ap.isUserField(all[i]) && ap.visible(all[i])) return all[i];
      }
      return null;
    },
    // The nearest text, email or tel input before `pw`, visible or not.
    userFieldAny(pw) {
      const all = ap.inputsOf(pw);
      for (let i = all.indexOf(pw) - 1; i >= 0; i--) {
        if (ap.isUserField(all[i])) return all[i];
      }
      return null;
    },
    // Filled, visible password fields of a form (or of the page, for `null`).
    filled(form) {
      return ap.scopeOf(form).filter((e) => ap.isPassword(e) && e.value !== '' && ap.visible(e));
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
