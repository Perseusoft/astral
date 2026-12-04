// Starts Swagger UI on /openapi.json; shows a message when the CDN bundle did not load.
if (typeof window.SwaggerUIBundle === 'function') {
  window.SwaggerUIBundle({
    url: '/openapi.json',
    dom_id: '#swagger-ui',
    tryItOutEnabled: true,
    persistAuthorization: true,
    displayRequestDuration: true,
  });
} else {
  document.getElementById('cdn-error').style.display = 'block';
}
