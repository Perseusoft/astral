// Starts Scalar on /openapi.json; shows a message when the CDN bundle did not load.
if (window.Scalar && typeof window.Scalar.createApiReference === 'function') {
  window.Scalar.createApiReference('#app', { url: '/openapi.json' });
} else {
  document.getElementById('cdn-error').style.display = 'block';
}
