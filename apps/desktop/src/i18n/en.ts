export default {
  // Topbar
  'app.name': 'astral',
  'topbar.ready': 'ready to help',

  // Presence Strip
  'presence.ready': 'ready — ask me anything',
  'presence.analyzing': 'analyzing',
  'presence.fetching': 'fetching data from services',
  'presence.streaming': 'generating response',

  // Input Bar
  'input.placeholder': 'Ask anything or tell me what to render...',

  // Chat Panel
  'chat.title': 'Chat',
  'chat.empty': 'No messages',
  'chat.thinking': 'Thinking',

  // Canvas
  'canvas.hello': 'Hello.',
  'canvas.subtitle': 'Tell me what you want to see or activate the microphone.',

  // Floating Panel
  'panel.balance': 'Total balance',
  'panel.movements': 'Recent movements',
  'panel.clear': 'clear',

  // Welcome Dialog
  'welcome.title': 'Welcome to Astral',
  'welcome.subtitle': 'The AI-agent browser that puts you in control of your data.',
  'welcome.intro': 'Astral is not a traditional browser. Instead of rendering websites, your AI agent connects directly to services and shows you exactly what you need — in the format you choose.',
  'welcome.uadp_desc': 'Services send structured data instead of HTML. Faster, lighter, no ads.',
  'welcome.agent_desc': 'Tell Astral what you want in natural language. The agent handles the rest.',
  'welcome.passkey_desc': 'Your identity is secured by hardware passkeys. No passwords ever leave your device.',
  'welcome.data_desc': 'You own the interface. Customize how every service looks and behaves.',

  'welcome.feature.discover.title': 'Discover Services',
  'welcome.feature.discover.desc': 'Ask Astral to connect to any service. It discovers UADP endpoints automatically.',
  'welcome.feature.finance.title': 'Banking & Finance',
  'welcome.feature.finance.desc': 'View transactions, balances, and spending across all your accounts in one place.',
  'welcome.feature.shopping.title': 'Shopping & Commerce',
  'welcome.feature.shopping.desc': 'Search products, compare prices, and track orders across marketplaces.',
  'welcome.feature.news.title': 'News & Articles',
  'welcome.feature.news.desc': 'Get clean articles without ads, popups, or cookie banners.',
  'welcome.feature.music.title': 'Music & Streaming',
  'welcome.feature.music.desc': 'Control your music, browse playlists, and discover new content.',
  'welcome.feature.privacy.title': 'Privacy First',
  'welcome.feature.privacy.desc': 'All auth happens locally via hardware passkeys. No data is shared between services.',

  'welcome.try_intro': 'Try asking Astral something. Click any suggestion or type your own in the input bar below.',
  'welcome.try.1': 'Show me trending videos on YouTube',
  'welcome.try.2': 'What are my recent bank transactions?',
  'welcome.try.3': 'Find headphones under $50 on Amazon',
  'welcome.try.4': 'Show me today\'s top news',

  'welcome.skip': 'Skip',
  'welcome.back': 'Back',
  'welcome.next': 'Next',
  'welcome.start': 'Get Started',
  'welcome.help_tooltip': 'Help & Guide',

  // Agent Status
  'status.idle': 'ready — ask me anything',
  'status.thinking': 'analyzing "{query}"',
  'status.fetching': 'fetching data from services',
  'status.streaming': 'generating response',
  'status.discovering': 'discovering UADP services...',
  'status.discovering_domains': 'probing {domains} for UADP...',
} as Record<string, string>;
