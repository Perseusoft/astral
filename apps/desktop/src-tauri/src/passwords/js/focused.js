// Rust re-reads, from this world, what the focus script reported: is the
// focused element of the top document a usable login field?
if (window !== window.top) return '0';
return AP.usableLoginField(document.activeElement) ? '1' : '0';
