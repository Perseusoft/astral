// Arguments: `origin` (what Rust expects), `u` (username), `p` (password).
// They are call arguments, never part of this source.
if (window !== window.top) return 'frame';
if (location.origin !== origin) return 'origin';
const usable = (e) => AP.onscreen(e) && !e.disabled && !e.readOnly;
const all = Array.from(document.querySelectorAll('input[type=password]')).filter(usable);
if (all.length === 0) return 'nofield';
// The focused password field, else the password field of the focused form,
// else the only candidate. Several candidates and no focus: refuse.
const focused = document.activeElement;
let pool = all;
if (all.includes(focused)) pool = [focused];
else if (focused instanceof HTMLElement && focused.form) {
  const inForm = all.filter((e) => e.form === focused.form);
  if (inForm.length > 0) pool = inForm;
}
if (pool.length !== 1) return 'many';
const pw = pool[0];
const user = AP.usernameFor(pw);
if (user && !user.disabled && !user.readOnly) AP.setValue(user, u);
AP.setValue(pw, p);
return 'ok';
