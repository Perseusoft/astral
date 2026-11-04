// Apply the saved theme before first paint (shared by the auth pages + mailbox).
document.documentElement.dataset.theme = localStorage.getItem('devlab:theme') ||
  (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
