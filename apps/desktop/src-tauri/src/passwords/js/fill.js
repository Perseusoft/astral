// Arguments: `origin` (what Rust expects), `u` (username), `p` (password).
// They are call arguments, never part of this source.
if (window !== window.top) return 'frame';
if (location.origin !== origin) return 'origin';
const pws = Array.from(document.querySelectorAll('input[type=password]')).filter((e) => AP.visible(e) && !e.disabled && !e.readOnly);
if (pws.length === 0) return 'nofield';
const pw = pws[0];
const user = AP.usernameFor(pw);
if (user && !user.disabled && !user.readOnly) AP.setValue(user, u);
AP.setValue(pw, p);
return 'ok';
