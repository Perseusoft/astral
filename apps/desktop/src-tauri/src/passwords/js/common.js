// Shared helpers of the password manager's page scripts. Run in an isolated
// JS world only; the page cannot see or call anything defined here.
const AP = {
  visible(el) {
    if (!el || !el.isConnected || el.getClientRects().length === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  },
  isPassword(el) {
    return el instanceof HTMLInputElement && (el.getAttribute('type') || '').toLowerCase() === 'password';
  },
  isUserField(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    return t === 'text' || t === 'email' || t === 'tel';
  },
  inputsOf(pw) {
    const list = pw.form ? pw.form.elements : document.querySelectorAll('input');
    return Array.from(list).filter((e) => e instanceof HTMLInputElement);
  },
  // The nearest visible text, email or tel input before `pw` in the same form.
  usernameFor(pw) {
    const all = AP.inputsOf(pw);
    for (let i = all.indexOf(pw) - 1; i >= 0; i--) {
      if (AP.isUserField(all[i]) && AP.visible(all[i])) return all[i];
    }
    return null;
  },
  // Filled, visible password fields of a form (or of the page, for `null`).
  filled(form) {
    const list = form ? form.elements : document.querySelectorAll('input');
    return Array.from(list).filter((e) => AP.isPassword(e) && e.value !== '' && AP.visible(e));
  },
  // Sign-up and change-password forms end with the new password.
  pick(fields) {
    return fields.length ? fields[fields.length - 1] : null;
  },
  setValue(el, v) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  },
};
