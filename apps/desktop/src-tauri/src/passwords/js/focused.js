// Rust re-reads, from this world, what the focus script reported: is the
// focused element of the top document a usable login field, and may a login be
// offered for it (#117)? A field that asks for a new password, that already
// holds one, or whose form posts to another origin gets no list.
if (window !== window.top) return '0';
const el = document.activeElement;
if (!AP.usableLoginField(el)) return '0';
const pw = AP.isPassword(el) ? el : AP.passwordOf(el);
if (!pw || AP.passwordVeto(pw) !== '') return '0';
return '1';
