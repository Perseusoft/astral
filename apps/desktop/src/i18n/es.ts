export default {
  // Topbar
  'app.name': 'astral',
  'topbar.ready': 'listo para ayudarte',

  // Presence Strip
  'presence.ready': 'listo — pregúntame lo que quieras',
  'presence.analyzing': 'analizando',
  'presence.fetching': 'obteniendo datos de los servicios',
  'presence.streaming': 'generando respuesta',

  // Input Bar
  'input.placeholder': 'Pregunta algo o dile qué renderizar...',

  // Chat Panel
  'chat.title': 'Chat',
  'chat.empty': 'Sin mensajes',
  'chat.thinking': 'Analizando',

  // Canvas
  'canvas.hello': 'Hola.',
  'canvas.subtitle': 'Dime qué quieres ver o activa el micrófono.',

  // Floating Panel
  'panel.balance': 'Balance total',
  'panel.movements': 'Movimientos recientes',
  'panel.clear': 'limpiar',

  // Welcome Dialog
  'welcome.title': 'Bienvenido a Astral',
  'welcome.subtitle': 'El navegador con agente IA que te da el control de tus datos.',
  'welcome.intro': 'Astral no es un navegador tradicional. En lugar de renderizar sitios web, tu agente IA se conecta directamente a los servicios y te muestra exactamente lo que necesitas — en el formato que tú elijas.',
  'welcome.uadp_desc': 'Los servicios envían datos estructurados en vez de HTML. Más rápido, más ligero, sin anuncios.',
  'welcome.agent_desc': 'Dile a Astral lo que quieres en lenguaje natural. El agente se encarga del resto.',
  'welcome.passkey_desc': 'Tu identidad está protegida por passkeys de hardware. Ninguna contraseña sale de tu dispositivo.',
  'welcome.data_desc': 'Tú controlas la interfaz. Personaliza cómo se ve y se comporta cada servicio.',

  'welcome.feature.discover.title': 'Descubrir Servicios',
  'welcome.feature.discover.desc': 'Pide a Astral conectarse a cualquier servicio. Descubre endpoints UADP automáticamente.',
  'welcome.feature.finance.title': 'Banca y Finanzas',
  'welcome.feature.finance.desc': 'Ve transacciones, saldos y gastos de todas tus cuentas en un solo lugar.',
  'welcome.feature.shopping.title': 'Compras y Comercio',
  'welcome.feature.shopping.desc': 'Busca productos, compara precios y rastrea pedidos en todos los marketplaces.',
  'welcome.feature.news.title': 'Noticias y Artículos',
  'welcome.feature.news.desc': 'Lee artículos limpios sin anuncios, popups ni banners de cookies.',
  'welcome.feature.music.title': 'Música y Streaming',
  'welcome.feature.music.desc': 'Controla tu música, explora playlists y descubre contenido nuevo.',
  'welcome.feature.privacy.title': 'Privacidad Primero',
  'welcome.feature.privacy.desc': 'Toda la autenticación es local via passkeys de hardware. Ningún dato se comparte entre servicios.',

  'welcome.try_intro': 'Prueba preguntándole algo a Astral. Haz clic en cualquier sugerencia o escribe la tuya en la barra de abajo.',
  'welcome.try.1': 'Muéstrame los videos tendencia en YouTube',
  'welcome.try.2': '¿Cuáles son mis transacciones bancarias recientes?',
  'welcome.try.3': 'Busca audífonos de menos de $50 en Amazon',
  'welcome.try.4': 'Muéstrame las noticias principales de hoy',

  'welcome.skip': 'Saltar',
  'welcome.back': 'Atrás',
  'welcome.next': 'Siguiente',
  'welcome.start': 'Comenzar',
  'welcome.help_tooltip': 'Ayuda y Guía',

  // Agent Status
  'status.idle': 'listo — pregúntame lo que quieras',
  'status.thinking': 'analizando "{query}"',
  'status.fetching': 'obteniendo datos de los servicios',
  'status.streaming': 'generando respuesta',
  'status.discovering': 'descubriendo servicios UADP...',
  'status.discovering_domains': 'probando {domains} para UADP...',
} as Record<string, string>;
