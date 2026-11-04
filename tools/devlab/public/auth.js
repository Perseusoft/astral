// DevLab auth pages (login / register / forgot / reset / account).
// Plain JS, no build step. The page is selected by <body data-page="…">.
'use strict';

(function () {
  const $ = (sel) => document.querySelector(sel);
  const params = new URLSearchParams(location.search);

  // Mirrors PASSWORD_RULES in server.mjs (also served at GET /api/auth/password-rules).
  const RULES = {
    length: (p) => p.length >= 8,
    upper: (p) => /\p{Lu}/u.test(p),
    lower: (p) => /\p{Ll}/u.test(p),
    digit: (p) => /\d/.test(p),
  };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  /** Forward `?fault=` from the page URL to API calls (per-request fault injection). */
  function apiUrl(path) {
    const faults = params.getAll('fault');
    if (!faults.length) return path;
    return path + (path.includes('?') ? '&' : '?') + faults.map((f) => 'fault=' + encodeURIComponent(f)).join('&');
  }

  async function api(method, path, body) {
    const res = await fetch(apiUrl(path), {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* non-JSON body */
    }
    return { res, data };
  }

  function show(el, text) {
    el.textContent = text;
    el.hidden = !text;
  }

  async function busy(button, fn) {
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
    try {
      return await fn();
    } finally {
      button.removeAttribute('aria-busy');
      button.disabled = false;
    }
  }

  function setFieldError(input, errEl, text) {
    show(errEl, text || '');
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  /** Live password rules + confirm-match indicator. Returns a validator. */
  function bindPasswordRules(pwInput, confirmInput, rulesList) {
    const confirmStatus = $('#confirm-status');
    const update = () => {
      const p = pwInput.value;
      for (const li of rulesList.querySelectorAll('[data-rule]')) {
        const met = RULES[li.dataset.rule](p);
        li.dataset.met = String(met);
        li.querySelector('.rule-icon').textContent = met ? '✓' : '✗';
        li.querySelector('.rule-state').textContent = met ? '(cumplido)' : '(pendiente)';
      }
      const c = confirmInput.value;
      if (!c) {
        confirmStatus.textContent = '';
        delete confirmStatus.dataset.match;
      } else {
        const match = c === p;
        confirmStatus.textContent = match ? 'Las contraseñas coinciden' : 'Las contraseñas no coinciden';
        confirmStatus.dataset.match = String(match);
      }
    };
    pwInput.addEventListener('input', update);
    confirmInput.addEventListener('input', update);
    update();
    return () => {
      const p = pwInput.value;
      const errors = {};
      if (!p) errors.password = 'Introduce una contraseña';
      else if (!Object.values(RULES).every((r) => r(p))) errors.password = 'La contraseña no cumple todos los requisitos';
      if (!confirmInput.value) errors.confirm = 'Repite la contraseña';
      else if (confirmInput.value !== p) errors.confirm = 'Las contraseñas no coinciden';
      return errors;
    };
  }

  function applyFieldErrors(form, map, errors) {
    let first = null;
    for (const [field, [input, errEl]] of Object.entries(map)) {
      setFieldError(input, errEl, errors[field]);
      if (errors[field] && !first) first = input;
    }
    return first;
  }

  // -------------------------------------------------------------------------
  const pages = {
    login() {
      const form = $('#login-form');
      const err = $('#login-error');
      const notice = $('#login-notice');
      if (params.get('logged_out') === '1') show(notice, 'Has cerrado sesión.');
      else if (params.get('reset') === '1') show(notice, 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.');
      else if (params.get('next')) show(notice, 'Inicia sesión para continuar.');

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        show(err, '');
        delete err.dataset.code;
        const email = form.email.value.trim();
        const password = form.password.value;
        if (!email || !password) {
          err.dataset.code = 'missing_fields';
          show(err, 'Introduce tu correo y tu contraseña');
          (email ? form.password : form.email).focus();
          return;
        }
        await busy($('#login-submit'), async () => {
          const { res, data } = await api('POST', '/api/auth/login', {
            email,
            password,
            remember: form.remember.checked,
            next: params.get('next') || '/account',
          });
          if (res.ok) {
            location.assign(data.redirect || '/account');
            return;
          }
          err.dataset.code = data.error?.code || 'error_' + res.status;
          show(err, data.error?.message || 'No se pudo iniciar sesión (' + res.status + ')');
          form.password.value = '';
          form.password.setAttribute('aria-invalid', 'true');
          form.password.focus();
        });
      });
    },

    register() {
      const form = $('#register-form');
      const summary = $('#register-error');
      const validatePw = bindPasswordRules(form.password, form.confirm, $('#register-rules'));
      const map = {
        name: [form.name, $('#error-name')],
        email: [form.email, $('#error-email')],
        password: [form.password, $('#error-password')],
        confirm: [form.confirm, $('#error-confirm')],
      };
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        show(summary, '');
        const errors = validatePw();
        if (!form.name.value.trim()) errors.name = 'Introduce tu nombre';
        const email = form.email.value.trim();
        if (!email) errors.email = 'Introduce tu correo electrónico';
        else if (!EMAIL_RE.test(email)) errors.email = 'Introduce un correo electrónico válido (ej. nombre@dominio.com)';
        let first = applyFieldErrors(form, map, errors);
        if (first) {
          show(summary, 'Revisa los campos marcados');
          first.focus();
          return;
        }
        await busy(form.querySelector('[type=submit]'), async () => {
          const { res, data } = await api('POST', '/api/auth/register', {
            name: form.name.value.trim(),
            email,
            password: form.password.value,
            confirm: form.confirm.value,
          });
          if (res.ok) {
            location.assign(data.redirect || '/account');
            return;
          }
          first = applyFieldErrors(form, map, data.error?.fields || {});
          summary.dataset.code = data.error?.code || 'error_' + res.status;
          show(summary, data.error?.message || 'No se pudo crear la cuenta (' + res.status + ')');
          (first || form.email).focus();
        });
      });
    },

    forgot() {
      const form = $('#forgot-form');
      const err = $('#forgot-error');
      const status = $('#forgot-status');
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        show(err, '');
        show(status, '');
        const email = form.email.value.trim();
        if (!EMAIL_RE.test(email)) {
          form.email.setAttribute('aria-invalid', 'true');
          show(err, 'Introduce un correo electrónico válido (ej. nombre@dominio.com)');
          form.email.focus();
          return;
        }
        form.email.removeAttribute('aria-invalid');
        await busy(form.querySelector('[type=submit]'), async () => {
          const { res, data } = await api('POST', '/api/auth/forgot', { email });
          if (res.ok) show(status, data.message);
          else show(err, data.error?.fields?.email || data.error?.message || 'No se pudo enviar el enlace (' + res.status + ')');
        });
      });
    },

    reset() {
      const form = $('#reset-form');
      const err = $('#reset-error');
      const validatePw = bindPasswordRules(form.password, form.confirm, $('#reset-rules'));
      const map = { password: [form.password, $('#error-password')], confirm: [form.confirm, $('#error-confirm')] };
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        show(err, '');
        delete err.dataset.code;
        let first = applyFieldErrors(form, map, validatePw());
        if (first) {
          show(err, 'Revisa los campos marcados');
          first.focus();
          return;
        }
        await busy(form.querySelector('[type=submit]'), async () => {
          const { res, data } = await api('POST', '/api/auth/reset', {
            token: params.get('token') || '',
            password: form.password.value,
            confirm: form.confirm.value,
          });
          if (res.ok) {
            form.hidden = true;
            $('#reset-success').hidden = false;
            $('[data-testid="reset-success"]').textContent = data.message;
            $('[data-testid="reset-login-link"]').focus();
            return;
          }
          first = applyFieldErrors(form, map, data.error?.fields || {});
          err.dataset.code = data.error?.code || 'error_' + res.status;
          show(err, res.status >= 500
            ? 'No se pudo actualizar la contraseña. Inténtalo de nuevo más tarde. (' + res.status + ')'
            : data.error?.message || 'No se pudo actualizar la contraseña (' + res.status + ')');
          if (first) first.focus();
        });
      });
    },

    async account() {
      const prefs = $('#prefs');
      const { res, data } = await api('GET', '/api/account');
      if (res.status === 401) {
        location.replace('/login?next=%2Faccount');
        return;
      }
      try {
        // With fault `console-error-on-account` the API omits `preferences`,
        // so this throws a TypeError that we report via console.error.
        $('[data-testid="account-language"]').textContent = data.preferences.language;
        $('[data-testid="account-newsletter"]').textContent = data.preferences.newsletter ? 'Suscrito' : 'No suscrito';
      } catch (e) {
        console.error('[devlab] No se pudieron mostrar las preferencias de la cuenta:', e);
        $('[data-testid="account-language"]').textContent = '—';
        $('[data-testid="account-newsletter"]').textContent = '—';
      }
      prefs.setAttribute('aria-busy', 'false');
    },
  };

  const page = document.body.dataset.page;
  if (pages[page]) pages[page]();
})();
