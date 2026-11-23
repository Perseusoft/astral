// Reports a submitted login to Rust. A user script in its own content world,
// with a message handler registered on that world only: scripts of the page
// cannot see `webkit.messageHandlers.astralPasswords` and cannot post to it.
(() => {
  const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.astralPasswords;
  if (!handler || window !== window.top) return;
  let last = 0;
  const report = (pw) => {
    if (!pw || pw.value === '') return;
    const user = AP.usernameFor(pw);
    if (!user || user.value.trim() === '') return;
    const now = Date.now();
    if (now - last < 1000) return; // click, then submit, of one attempt
    last = now;
    handler.postMessage(JSON.stringify({ u: user.value, p: pw.value }));
  };
  document.addEventListener('submit', (e) => {
    if (e.target instanceof HTMLFormElement) report(AP.pick(AP.filled(e.target)));
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Enter' || e.isComposing || !AP.isPassword(e.target)) return;
    report(AP.pick(AP.filled(e.target.form)) || e.target);
  }, true);
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const b = e.target.closest('button, input[type=submit], input[type=image]');
    if (!b || !b.form) return;
    const type = (b.getAttribute('type') || 'submit').toLowerCase();
    if (type !== 'submit' && type !== 'image') return;
    report(AP.pick(AP.filled(b.form)));
  }, true);
})();
