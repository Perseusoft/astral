// OpenAPI 3.1 description of the DevLab Store API (served at /openapi.json).
// It mirrors what server.mjs really does; test/openapi.test.mjs calls every
// operation below against a live server and checks the status is declared.

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema, example) => ({ 'application/json': { schema, ...(example === undefined ? {} : { example }) } });
const errorRes = (description, code, message) => ({
  description,
  content: json(ref('Error'), { error: { code, message, requestId: '6f1c2a52-0000-4000-8000-000000000000' } }),
});
const body = (schema, example, required = true) => ({ required, content: json(schema, example) });

const PRODUCT = {
  id: 'p-1',
  name: 'Mechanical keyboard',
  price: 89.9,
  stock: 12,
  category: 'peripherals',
};
const USER = { name: 'Demo User', email: 'demo@devlab.test', createdAt: '2026-01-01T00:00:00.000Z', lastLoginAt: null };
const SET_COOKIE = {
  'Set-Cookie': { description: 'Sets the HttpOnly `devlab_session` cookie (and a readable `devlab_user` cookie).', schema: { type: 'string' } },
};

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'DevLab Store API',
    version: '1.0.0',
    description: [
      'A local, fake store API served by DevLab (`tools/devlab`) so you can try Swagger UI, Scalar and Astral against a backend you control.',
      'State lives in memory and resets with `POST /__devlab/reset` or a restart. Nothing here is a real service.',
      '',
      'Authentication is a session cookie (`devlab_session`) set by the login endpoints; the browser sends it back on the same origin. Orders also accept an optional `Authorization: Bearer fake-token-...` header, which is only recorded, never enforced.',
      '',
      'Not described here on purpose: the internal `/__devlab/*` admin endpoints (state, reset, faults, clock, mailbox), the HTML pages, and the streaming endpoints `GET /api/streams/sse` and `GET /api/streams/open`, which never end and do not fit Try it out. `GET /api/streams/ndjson`, `POST /api/streams/push` and `GET /api/streams/state` are included.',
      '',
      'Any `/api/auth/*` and `/api/account` call also accepts `?fault=<name>` or an `X-DevLab-Fault` header (`login-slow`, `mail-missing`, `reset-500`, `reset-ignores-password`, `console-error-on-account`) to inject a deliberate bug.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This DevLab server (same origin, any port)' }],
  tags: [
    { name: 'Catalog', description: 'Products, search and the cacheable config.' },
    { name: 'Orders', description: 'Create and read orders; checkout always fails on purpose.' },
    { name: 'Auth', description: 'Legacy demo login and the full account flows (register, login, password reset).' },
    { name: 'Account', description: 'Calls that need a signed-in session.' },
    { name: 'Diagnostics', description: 'Flaky, slow, large and streaming responses for exercising tooling.' },
  ],
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'devlab_session', description: 'Session cookie set by `POST /api/login` or `POST /api/auth/login`. Sign in first; the browser then sends it automatically.' },
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'fake-token-*', description: 'Optional on `POST /api/orders`. Use the `clientToken` returned by `POST /api/login`. Only recorded (`authorizationReceived`), never enforced.' },
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'requestId'],
            properties: {
              code: { type: 'string', examples: ['not_found'] },
              message: { type: 'string' },
              requestId: { type: 'string', description: 'Same value as the `X-Request-Id` response header.' },
              fields: { type: 'object', additionalProperties: { type: 'string' }, description: 'Per-field messages on 409/422.' },
            },
          },
        },
      },
      Product: {
        type: 'object',
        required: ['id', 'name', 'price', 'stock', 'category'],
        properties: {
          id: { type: 'string', examples: ['p-1'] },
          name: { type: 'string' },
          price: { type: 'number' },
          stock: { type: 'integer' },
          category: { type: 'string', enum: ['peripherals', 'displays', 'accessories', 'audio'] },
        },
      },
      OrderItem: {
        type: 'object',
        required: ['productId'],
        properties: {
          productId: { type: 'string', description: 'A product id such as `p-1` (see `GET /api/products`). Unknown ids count as 0 in the total.', examples: ['p-1'] },
          qty: { type: 'integer', minimum: 1, default: 1 },
        },
      },
      NewOrder: { type: 'object', required: ['items'], properties: { items: { type: 'array', minItems: 1, items: ref('OrderItem') } } },
      Order: {
        type: 'object',
        required: ['id', 'status', 'total', 'items'],
        properties: {
          id: { type: 'integer', examples: [1000] },
          status: { type: 'string', examples: ['created', 'shipped'] },
          total: { type: 'number' },
          items: { type: 'array', items: ref('OrderItem') },
          createdAt: { type: 'string', format: 'date-time', description: 'Only on `GET /api/orders/{id}`.' },
          authorizationReceived: { type: 'boolean', description: 'Only on creation: whether a `Bearer fake-token-...` header arrived.' },
        },
      },
      PublicUser: {
        type: 'object',
        required: ['name', 'email', 'createdAt', 'lastLoginAt'],
        properties: {
          name: { type: 'string' },
          email: { type: 'string', format: 'email' },
          createdAt: { type: 'string', format: 'date-time' },
          lastLoginAt: { type: ['string', 'null'], format: 'date-time' },
        },
      },
      Ok: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } },
    },
  },
  paths: {
    '/api/products': {
      get: {
        tags: ['Catalog'],
        operationId: 'listProducts',
        summary: 'List the catalog',
        description: 'Takes about 40 ms. Also sets a `devlab_last_catalog` cookie.',
        parameters: [{ name: 'source', in: 'query', required: false, description: 'Echoed back in `source`; the demo page sends `fetch` or `xhr`.', schema: { type: 'string', default: 'fetch' }, example: 'swagger' }],
        responses: {
          200: {
            description: 'The product list.',
            content: json(
              { type: 'object', required: ['items', 'total', 'source'], properties: { items: { type: 'array', items: ref('Product') }, total: { type: 'integer' }, source: { type: 'string' } } },
              { items: [PRODUCT], total: 6, source: 'swagger' },
            ),
          },
        },
      },
    },
    '/api/search': {
      get: {
        tags: ['Catalog'],
        operationId: 'searchProducts',
        summary: 'Search products (slow)',
        description: 'Deliberately slow: about 2.5 s. Matches the name or the category; an empty `q` returns everything.',
        parameters: [{ name: 'q', in: 'query', required: false, schema: { type: 'string' }, example: 'keyboard' }],
        responses: {
          200: {
            description: 'Matching products.',
            content: json({ type: 'object', required: ['q', 'items', 'total'], properties: { q: { type: 'string' }, items: { type: 'array', items: ref('Product') }, total: { type: 'integer' } } }, { q: 'keyboard', items: [PRODUCT], total: 1 }),
          },
        },
      },
    },
    '/api/config': {
      get: {
        tags: ['Catalog'],
        operationId: 'getConfig',
        summary: 'Store config (ETag, 1 h cache)',
        description: 'Send the returned `ETag` back in `If-None-Match` to get a 304 with no body.',
        parameters: [{ name: 'If-None-Match', in: 'header', required: false, schema: { type: 'string' } }],
        responses: {
          200: {
            description: 'The config, with an `ETag` header.',
            headers: { ETag: { schema: { type: 'string' } } },
            content: json(
              { type: 'object', properties: { currency: { type: 'string' }, locale: { type: 'string' }, features: { type: 'object', additionalProperties: { type: 'boolean' } }, bootId: { type: 'string' }, servedAt: { type: 'string', format: 'date-time' } } },
              { currency: 'EUR', locale: 'en-US', features: { search: true, checkout: true, reports: true }, bootId: 'a1b2c3d4', servedAt: '2026-01-01T00:00:00.000Z' },
            ),
          },
          304: { description: 'The `ETag` matched; no body.' },
        },
      },
    },
    '/api/orders': {
      post: {
        tags: ['Orders'],
        operationId: 'createOrder',
        summary: 'Create an order',
        description: 'Takes about 115 ms. Product ids are strings such as `p-1`.',
        security: [{}, { bearerAuth: [] }],
        requestBody: body(ref('NewOrder'), { items: [{ productId: 'p-1', qty: 2 }] }),
        responses: {
          201: {
            description: 'Order created. `Location` is the order page.',
            headers: { Location: { schema: { type: 'string' } } },
            content: json(ref('Order'), { id: 1000, status: 'created', total: 179.8, items: [{ productId: 'p-1', qty: 2 }], authorizationReceived: false }),
          },
          400: errorRes('The body is not valid JSON.', 'server_error', 'invalid JSON body'),
          422: errorRes('`items` is missing or empty.', 'invalid_order', 'The order must contain at least one item'),
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        tags: ['Orders'],
        operationId: 'getOrder',
        summary: 'Get an order',
        description: 'A canned shipped order for any numeric id (it does not look up orders created with `POST /api/orders`). A non-numeric id is a 404.',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' }, example: 1000 }],
        responses: {
          200: { description: 'The order.', content: json(ref('Order'), { id: 1000, status: 'shipped', createdAt: '2026-01-01T00:00:00.000Z', items: [{ productId: 'p-1', qty: 1 }, { productId: 'p-4', qty: 2 }], total: 109.88 }) },
          404: errorRes('Not a numeric id.', 'not_found', 'Not found: GET /api/orders/abc'),
        },
      },
    },
    '/api/checkout': {
      post: {
        tags: ['Orders'],
        operationId: 'checkout',
        summary: 'Pay (always fails)',
        description: 'Always answers 500 with `X-Error-Code: PGW_TIMEOUT` after about 180 ms. The body, if any, is ignored.',
        requestBody: body({ type: 'object' }, { orderId: 1000 }, false),
        responses: { 500: { ...errorRes('Simulated payment gateway failure.', 'payment_gateway_error', 'The payment gateway did not respond (simulated)'), headers: { 'X-Error-Code': { schema: { type: 'string', examples: ['PGW_TIMEOUT'] } } } } },
      },
    },
    '/api/login': {
      post: {
        tags: ['Auth'],
        operationId: 'legacyLogin',
        summary: 'Legacy demo login',
        description: 'The fixed demo credentials are user `demo`, password `demo`. Opens a session as the seeded demo account, so `/api/account` works afterwards.',
        requestBody: body({ type: 'object', required: ['user', 'password'], properties: { user: { type: 'string' }, password: { type: 'string', format: 'password' } } }, { user: 'demo', password: 'demo' }),
        responses: {
          200: {
            description: 'Signed in.',
            headers: SET_COOKIE,
            content: json({ type: 'object', required: ['ok', 'user', 'clientToken'], properties: { ok: { type: 'boolean' }, user: { type: 'string' }, clientToken: { type: 'string', description: 'A `fake-token-...` value for the optional bearer header.' } } }, { ok: true, user: 'demo', clientToken: 'fake-token-0123456789ab' }),
          },
          401: errorRes('Wrong credentials.', 'invalid_credentials', 'Incorrect username or password'),
        },
      },
    },
    '/api/logout': {
      post: {
        tags: ['Auth'],
        operationId: 'legacyLogout',
        summary: 'Legacy logout',
        description: 'Ends the session, if any, and clears the cookies. Always 200.',
        responses: { 200: { description: 'Signed out.', content: json({ type: 'object', properties: { ok: { type: 'boolean' }, hadSession: { type: 'boolean' } } }, { ok: true, hadSession: false }) } },
      },
    },
    '/api/me': {
      get: {
        tags: ['Account'],
        operationId: 'whoAmI',
        summary: 'Who am I (never 401)',
        description: 'Reports whether a session exists and the names (never the values) of the cookies the server saw.',
        security: [{}, { cookieAuth: [] }],
        responses: {
          200: {
            description: 'Session state.',
            content: json(
              { type: 'object', properties: { loggedIn: { type: 'boolean' }, user: { type: ['string', 'null'] }, cookiesSeenByServer: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, httpOnly: { type: 'boolean' } } } } } },
              { loggedIn: false, user: null, cookiesSeenByServer: [] },
            ),
          },
        },
      },
    },
    '/api/profile': {
      get: {
        tags: ['Account'],
        operationId: 'getProfile',
        summary: 'Profile (needs a session)',
        security: [{ cookieAuth: [] }],
        responses: {
          200: {
            description: 'The profile.',
            content: json({ type: 'object', properties: { user: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, memberSince: { type: 'string', format: 'date-time' }, orders: { type: 'integer' } } }, { user: 'demo', name: 'Demo User', email: 'demo@devlab.local', memberSince: '2026-01-01T00:00:00.000Z', orders: 0 }),
          },
          401: { ...errorRes('No session.', 'unauthenticated', 'You must sign in to view the profile'), headers: { 'WWW-Authenticate': { schema: { type: 'string', examples: ['Cookie realm="devlab"'] } } } },
        },
      },
    },
    '/api/auth/password-rules': {
      get: {
        tags: ['Auth'],
        operationId: 'passwordRules',
        summary: 'Password rules',
        description: 'Cacheable for 1 h.',
        responses: {
          200: {
            description: 'The rules a password must meet.',
            content: json({ type: 'object', properties: { rules: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } } } }, maxLength: { type: 'integer' } } }, { rules: [{ id: 'length', text: 'At least 8 characters' }], maxLength: 128 }),
          },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        operationId: 'register',
        summary: 'Create an account and sign in',
        requestBody: body(
          { type: 'object', required: ['name', 'email', 'password', 'confirm'], properties: { name: { type: 'string', maxLength: 80 }, email: { type: 'string', format: 'email' }, password: { type: 'string', format: 'password' }, confirm: { type: 'string', format: 'password' } } },
          { name: 'New User', email: 'new.user@example.com', password: 'ChangeMe123', confirm: 'ChangeMe123' },
        ),
        responses: {
          201: { description: 'Account created and signed in.', headers: { ...SET_COOKIE, Location: { schema: { type: 'string' } } }, content: json({ type: 'object', properties: { ok: { type: 'boolean' }, user: ref('PublicUser'), redirect: { type: 'string' } } }, { ok: true, user: USER, redirect: '/account' }) },
          400: errorRes('The body is not valid JSON.', 'server_error', 'invalid JSON body'),
          409: errorRes('The email is already registered.', 'email_taken', 'An account with that email already exists'),
          422: errorRes('A field failed validation (see `error.fields`).', 'validation_failed', 'Check the highlighted fields'),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        operationId: 'login',
        summary: 'Sign in with email and password',
        description: 'Five failed attempts for an email lock it for 60 s (423 with `Retry-After`). The seeded account is `demo@devlab.test`; its password is shown on the DevLab home page and in the README.',
        requestBody: body(
          { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', format: 'password' }, remember: { type: 'boolean' }, next: { type: 'string', description: 'Same-site path to return in `redirect`.' } } },
          { email: 'demo@devlab.test', password: 'your-password', remember: false },
        ),
        responses: {
          200: { description: 'Signed in.', headers: SET_COOKIE, content: json({ type: 'object', properties: { ok: { type: 'boolean' }, user: ref('PublicUser'), remember: { type: 'boolean' }, redirect: { type: 'string' } } }, { ok: true, user: USER, remember: false, redirect: '/account' }) },
          400: errorRes('Email or password is missing.', 'missing_fields', 'Enter your email and password'),
          401: errorRes('Wrong credentials; `error.attemptsRemaining` counts down.', 'invalid_credentials', 'Incorrect email or password. 4 attempts left.'),
          423: { ...errorRes('Too many failed attempts; see `error.retryAfter`.', 'account_locked', 'Account temporarily locked after too many failed attempts. Try again in 60 seconds.'), headers: { 'Retry-After': { schema: { type: 'string' } } } },
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['Auth'],
        operationId: 'logout',
        summary: 'Sign out',
        responses: { 200: { description: 'Signed out (always 200).', content: json({ type: 'object', properties: { ok: { type: 'boolean' }, hadSession: { type: 'boolean' } } }, { ok: true, hadSession: false }) } },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['Account'],
        operationId: 'authMe',
        summary: 'Current account session',
        security: [{ cookieAuth: [] }],
        responses: {
          200: { description: 'The signed-in user.', content: json({ type: 'object', properties: { user: ref('PublicUser'), session: { type: 'object', properties: { createdAt: { type: 'string', format: 'date-time' }, remember: { type: 'boolean' } } } } }, { user: USER, session: { createdAt: '2026-01-01T00:00:00.000Z', remember: false } }) },
          401: errorRes('No session.', 'unauthenticated', 'You are not signed in'),
        },
      },
    },
    '/api/account': {
      get: {
        tags: ['Account'],
        operationId: 'getAccount',
        summary: 'Account details',
        security: [{ cookieAuth: [] }],
        responses: {
          200: { description: 'The account and its preferences.', content: json({ allOf: [ref('PublicUser'), { type: 'object', properties: { preferences: { type: 'object', properties: { language: { type: 'string' }, newsletter: { type: 'boolean' } } } } }] }, { ...USER, preferences: { language: 'en-US', newsletter: false } }) },
          401: errorRes('No session.', 'unauthenticated', 'You must sign in to view your account'),
        },
      },
    },
    '/api/auth/forgot': {
      post: {
        tags: ['Auth'],
        operationId: 'forgotPassword',
        summary: 'Request a password reset email',
        description: 'Always answers the same message for a valid email, registered or not. The email lands in the DevLab mailbox at `/__devlab/mailbox.json`.',
        requestBody: body({ type: 'object', required: ['email'], properties: { email: { type: 'string', format: 'email' } } }, { email: 'demo@devlab.test' }),
        responses: {
          200: { description: 'Accepted.', content: json({ type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' } } }, { ok: true, message: "If that email is registered, we've sent you a link to reset your password." }) },
          422: errorRes('The email is missing or malformed.', 'validation_failed', 'Check the highlighted fields'),
        },
      },
    },
    '/api/auth/reset': {
      get: {
        tags: ['Auth'],
        operationId: 'checkResetToken',
        summary: 'Check a reset token',
        parameters: [{ name: 'token', in: 'query', required: true, schema: { type: 'string' }, example: 'token-from-the-mailbox' }],
        responses: {
          200: { description: 'The token is valid.', content: json({ type: 'object', properties: { ok: { type: 'boolean' }, email: { type: 'string', description: 'Masked.' }, expiresAt: { type: 'string', format: 'date-time' } } }, { ok: true, email: 'd•••@devlab.test', expiresAt: '2026-01-01T00:15:00.000Z' }) },
          400: errorRes('No token given.', 'token_missing', 'The reset link is missing its token.'),
          404: errorRes('Unknown token.', 'token_unknown', 'This reset link is not valid.'),
          410: errorRes('The token was used or has expired.', 'token_expired', 'This link has expired (links are valid for 15 minutes). Request a new one.'),
        },
      },
      post: {
        tags: ['Auth'],
        operationId: 'resetPassword',
        summary: 'Set a new password with a reset token',
        description: 'Take the token from the mailbox email. A successful reset signs the account out everywhere.',
        requestBody: body(
          { type: 'object', required: ['token', 'password', 'confirm'], properties: { token: { type: 'string' }, password: { type: 'string', format: 'password' }, confirm: { type: 'string', format: 'password' } } },
          { token: 'token-from-the-mailbox', password: 'ChangeMe123', confirm: 'ChangeMe123' },
        ),
        responses: {
          200: { description: 'Password updated.', content: json({ type: 'object', properties: { ok: { type: 'boolean' }, message: { type: 'string' }, redirect: { type: 'string' } } }, { ok: true, message: 'Password updated. You can now sign in.', redirect: '/login?reset=1' }) },
          400: errorRes('No token given.', 'token_missing', 'The reset link is missing its token.'),
          404: errorRes('Unknown token.', 'token_unknown', 'This reset link is not valid.'),
          410: errorRes('The token was used or has expired.', 'token_used', 'This link has already been used. Request a new one.'),
          422: errorRes('The password failed validation.', 'validation_failed', 'Check the highlighted fields'),
          500: errorRes('Only with the `reset-500` fault.', 'internal_error', 'Internal error while updating the password (simulated)'),
        },
      },
    },
    '/api/report': {
      get: {
        tags: ['Diagnostics'],
        operationId: 'getReport',
        summary: 'Large streamed report',
        description: 'About 1.5 MB of JSON sent as 12 chunks over about 1.2 s. Swagger UI and Scalar may be slow to render it.',
        responses: { 200: { description: 'The report (chunked).', content: json({ type: 'object', properties: { title: { type: 'string' }, rows: { type: 'array', items: { type: 'object' } }, totalRows: { type: 'integer' } } }) } },
      },
    },
    '/api/flaky': {
      get: {
        tags: ['Diagnostics'],
        operationId: 'flaky',
        summary: 'Fails half of the time',
        responses: {
          200: { description: 'Lucky call.', content: json({ type: 'object', properties: { ok: { type: 'boolean' }, attempt: { type: 'integer' } } }, { ok: true, attempt: 1 }) },
          503: { ...errorRes('Unlucky call.', 'service_unavailable', 'Service temporarily unavailable'), headers: { 'Retry-After': { schema: { type: 'string', examples: ['2'] } } } },
        },
      },
    },
    '/api/streams/ndjson': {
      get: {
        tags: ['Diagnostics'],
        operationId: 'streamNdjson',
        summary: 'Three NDJSON lines, 300 ms apart',
        responses: { 200: { description: 'One JSON object per line.', content: { 'application/x-ndjson': { schema: { type: 'string' }, example: '{"seq":1,"done":false,"token":"..."}\n' } } } },
      },
    },
    '/api/streams/push': {
      post: {
        tags: ['Diagnostics'],
        operationId: 'streamPush',
        summary: 'Push text to every WebSocket and SSE client',
        description: 'Sends `text` (or the whole body as JSON when `text` is absent) to the clients connected to `/ws` and `GET /api/streams/sse`.',
        requestBody: body({ type: 'object', properties: { text: { type: 'string' } } }, { text: 'hello from the API docs' }),
        responses: { 200: { description: 'How many clients received it.', content: json({ type: 'object', properties: { pushed: { type: 'boolean' }, websockets: { type: 'integer' }, sse: { type: 'integer' } } }, { pushed: true, websockets: 0, sse: 0 }) } },
      },
    },
    '/api/streams/state': {
      get: {
        tags: ['Diagnostics'],
        operationId: 'streamState',
        summary: 'Open stream counters',
        responses: { 200: { description: 'Counters.', content: json({ type: 'object', properties: { websockets: { type: 'integer' }, sse: { type: 'integer' }, connections: { type: 'integer' }, openFetches: { type: 'integer' } } }, { websockets: 0, sse: 0, connections: 0, openFetches: 0 }) } },
      },
    },
  },
};
