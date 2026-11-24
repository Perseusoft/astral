// Arguments: `origin` (what Rust expects), `u` (username), `p` (password),
// `bound` ('1' for a pick from the suggestion list, #116). They are call
// arguments, never part of this source.
if (window !== window.top) return 'frame';
if (location.origin !== origin) return 'origin';
const usable = (e) => AP.onscreen(e) && !e.disabled && !e.readOnly;
const all = Array.from(document.querySelectorAll('input[type=password]')).filter(usable);
if (all.length === 0) return 'nofield';
const focused = document.activeElement;
let pool = all;
if (bound === '1') {
  // A pick from the suggestion list fills the login of the field the user
  // focused, as the focus script recorded it in this world, and only while it
  // is still there, still usable, and still (or its form still) focused.
  const rec = globalThis.__astralPwReported;
  const el = rec ? rec.el : null;
  if (!el || !el.isConnected || !AP.usableLoginField(el)) return 'nofield';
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
const user = AP.usernameFor(pw);
if (user && !user.disabled && !user.readOnly) AP.setValue(user, u);
AP.setValue(pw, p);
return 'ok';
