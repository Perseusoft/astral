// Arguments: `origin` (what Rust expects), `u` (username), `p` (password),
// `bound` ('1' for a pick from the suggestion list, #116). They are call
// arguments, never part of this source.
if (window !== window.top) return 'frame';
if (location.origin !== origin) return 'origin';
const usable = (e) => AP.onscreen(e) && !e.disabled && !e.readOnly;
const all = AP.qsa('input[type=password]').filter(usable);
if (all.length === 0) return 'nofield';
const focused = AP.active();
let pool = all;
if (bound === '1') {
  // A pick from the suggestion list fills the login of the field the user
  // focused, as the focus script recorded it in this world, and only while it
  // is still there, still usable, and still (or its form still) focused.
  const rec = globalThis.__astralPwReported;
  const el = rec ? rec.el : null;
  if (!el) return 'nofield';
  // A field that was a password field when the user focused it and no longer is.
  if (rec.pw && !AP.isPassword(el)) return 'typechanged';
  if (!el.isConnected || !AP.usableLoginField(el)) return 'nofield';
  if (focused !== el && !(focused instanceof HTMLElement && focused.form && focused.form === el.form)) return 'nofield';
  pool = AP.isPassword(el) ? all.filter((e) => e === el) : all.filter((e) => AP.usernameFor(e) === el);
  if (pool.length === 0) return 'nofield';
} else if (all.includes(focused)) {
  // The focused password field, else the password field of the focused form,
  // else the only candidate. Several candidates and no focus: refuse.
  pool = [focused];
} else if (focused instanceof HTMLElement && focused.form) {
  const inForm = all.filter((e) => e.form === focused.form);
  if (inForm.length > 0) pool = inForm;
}
if (pool.length !== 1) return 'many';
const pw = pool[0];
// #117: never into a form that posts elsewhere, a new-password field, or a
// field that already holds a password; never a login the field cannot hold;
// never over a different username the user (or the site) put there.
const veto = AP.passwordVeto(pw);
if (veto) return veto;
if (pw.maxLength >= 0 && p.length > pw.maxLength) return 'maxlen';
const user = AP.usernameFor(pw);
const fillUser = !!user && !user.disabled && !user.readOnly;
// A username field that is there (read-only, disabled or out of sight too)
// holding a different value is never contradicted.
for (const field of [user, AP.userFieldAny(pw)]) {
  if (field && field.value !== '' && field.value !== u) return 'typed';
}
if (fillUser && user.maxLength >= 0 && u.length > user.maxLength) return 'maxlen';
if (fillUser) AP.setValue(user, u);
AP.setValue(pw, p);
return 'ok';
