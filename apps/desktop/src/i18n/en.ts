/**
 * English UI strings — the canonical dictionary.
 *
 * Key convention: `<area>.<group>.<name>`, lowercase, `_` inside a segment.
 * `area` is the surface the string appears on (`input`, `topbar`, `panel`,
 * `settings`, `chat`, …) plus two cross-cutting areas: `common` for words
 * reused everywhere (Save, Cancel, Close) and `error` for failure copy.
 *
 * Every key here MUST also exist in `es.ts` — see the parity test in
 * `i18n/i18n.test.ts`. `t()` falls back to English on a miss, so a gap would
 * otherwise be invisible.
 *
 * Interpolation: `{name}` placeholders, filled via `t(key, { name: '…' })`.
 * Never build a sentence by concatenating two translated fragments — word
 * order differs between languages.
 */
export default {
  // ── Common ────────────────────────────────────────────────────────────
  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.default': 'Default',
  'common.delete': 'Delete',
  'common.dismiss': 'Dismiss',
  'common.done': 'Done.',
  'common.back': 'Back',
  'common.back_arrow': '← Back',
  'common.edit': 'Edit',
  'common.item': 'Item',
  'common.loading': 'Loading…',
  'common.other': 'Other',
  'common.read_more': '↓ Read more',
  'common.send': 'Send',
  'common.show_less': '↑ Show less',
  'common.unknown': 'Unknown',
  'common.unknown_error': 'unknown error',
  'common.remove': 'Remove',
  'common.removing': 'Removing…',
  'common.save': 'Save',
  'common.saved': 'Saved',
  'common.saving': 'Saving…',
  'common.untitled': 'Untitled',

  // ── Errors ────────────────────────────────────────────────────────────
  'error.ai_busy': 'The AI is busy right now. Please try again in a minute.',
  'error.check_connection': 'Check your connection.',
  'error.gateway_unreachable': 'Could not reach the gateway ({url}). {detail}',
  'error.generic': 'Something went wrong. Please try again.',
  'error.prefixed': 'Error: {detail}',
  'error.quota.gemini': 'Gemini free tier is out of quota right now. Switch to Qwen or Llama from the model selector (top right) to keep going.',
  'error.quota.model': '{model} is out of quota right now. Try another model from the top-right selector.',
  'error.timeout': 'Request timed out. The AI might be overloaded — try again in a moment.',
  'error.too_many_requests': 'Too many requests. Please wait a moment and try again.',
  'error.with_status': 'Error ({status})',

  // ── Topbar ────────────────────────────────────────────────────────────
  'app.name': 'astral',
  'topbar.ready': 'ready to help',
  'topbar.workspace': 'Workspace',
  'topbar.workspace_show': 'Show the open panels',
  'topbar.workspace_hide': 'Hide the panel list',
  'topbar.notifications': 'Notifications',
  'topbar.cart': 'Cart ({count})',
  'topbar.settings': 'Settings — API Keys',
  'topbar.theme.light': 'Light mode',
  'topbar.theme.dark': 'Dark mode',
  'topbar.model': 'Model: {model}',
  'topbar.model_auto_tip': 'Let Astral pick the fastest model available',
  'topbar.model_select_tip': 'Always use {model}',
  'topbar.model_cooldown_tip': '{model} is rate-limited — try it anyway',
  'topbar.fallback': 'fallback',
  'topbar.quota_out': 'Quota out',
  'topbar.music.show': 'Click to show music panel',
  'topbar.streaming.show': 'Show player controls',
  'topbar.streaming.show_video': 'Show the video here',
  'topbar.streaming.popover': '{service} — now playing',
  'topbar.streaming.in_window': 'Playing in the {service} window',
  'topbar.streaming.no_video': 'No video to show',
  'topbar.streaming.live': 'LIVE',
  'topbar.streaming.seek': 'Playback position',
  'topbar.streaming.back10': 'Back 10 seconds',
  'topbar.streaming.forward10': 'Forward 10 seconds',
  'topbar.streaming.go_to_panel': 'Go to panel',
  'topbar.streaming.go_to_window': 'Go to window',
  'topbar.url.open': 'Open URL',
  'topbar.url.tip': 'Open a web address — ⌘L / Ctrl+L',
  'topbar.url.placeholder': 'example.com or search…',

  // ── Media player ──────────────────────────────────────────────────────
  'player.prev': 'Previous track',
  'player.next': 'Next track',
  'player.play': 'Play',
  'player.pause': 'Pause',

  // ── Presence Strip ────────────────────────────────────────────────────
  'presence.ready': 'ready — ask me anything',
  'presence.analyzing': 'analyzing',
  'presence.fetching': 'fetching data from services',
  'presence.streaming': 'generating response',

  // ── Input Bar ─────────────────────────────────────────────────────────
  'input.placeholder': 'Ask anything or tell me what to render...',
  'input.placeholder.selection': 'Ask about selected items...',
  'input.examples.aria': 'Show example queries',
  'input.examples.title': 'Examples of what to ask',
  'input.examples.hint': 'Tap me for examples',
  'input.examples.heading': 'Try asking Astral',
  'input.examples.run': 'Ask: {query}',
  'input.send.uadp': 'Send (UADP)',
  'input.send.uadp_tip': 'Search your connected services — Enter',
  'input.send.web': 'Send (Web)',
  'input.send.web_tip': 'Search the live web — Enter',

  'input.model.aria': 'Change model',
  'input.model.tooltip': 'Model: {model} — click to change',
  'input.model.auto': 'Auto',
  'input.model.auto_fallback': 'Auto (fallback)',
  // A model the backend would not accept. Names the model, says nothing took
  // effect, and carries the reason verbatim — the user is the only one who can
  // pick a different one.
  'input.model.refused': 'Astral could not switch to {model} ({id}) — {reason}. Still using the previous model.',
  'input.model.switch_title': 'Switch to {model}?',
  'input.model.switch_desc': 'Your current conversation stays by default. Choose to keep it or start a clean chat with the new model.',
  'input.model.keep': 'Keep conversation',
  'input.model.keep_desc': 'Continue with full context',
  'input.model.keep_tip': 'Hand the whole conversation to the new model',
  'input.model.fresh': 'Start fresh',
  'input.model.fresh_desc': 'Clear the chat and canvas, begin new',
  'input.model.fresh_tip': 'Discard the conversation and the open panels',
  'input.model.cancel_tip': 'Stay on the current model',

  'input.mode.aria': 'Change search mode',
  'input.mode.uadp.tooltip': 'Search your connected services',
  'input.mode.uadp.desc': 'Search your connected apps — bank, email, social, shopping.',
  'input.mode.web.tooltip': 'Search the live internet',
  'input.mode.web.desc': 'Search the live internet and synthesise results from public pages.',

  'input.selection.count': '{count} selected',
  'input.selection.prefix': '[{count} selected]',
  'input.selection.clear': 'Clear selection',
  'input.selection.tooltip': 'Review the items you picked',
  'input.selection.remove_one': 'Drop this one from the selection',
  'input.selection.heading': 'Selected items',

  // ── Voice / talk mode ─────────────────────────────────────────────────
  'voice.listening': 'Listening...',
  'voice.listening_talk': 'Listening — talk mode',
  'voice.speaking': 'Speaking...',
  'voice.heard_waiting': 'Heard you — waiting',
  'voice.talk.aria_on': 'Turn on talk mode',
  'voice.talk.aria_off': 'Turn off talk mode',
  'voice.title.on': 'Talk mode ON ({lang}) — click to stop',
  'voice.title.off': 'Talk to Astral hands-free ({lang})',
  'voice.title.error': 'Voice error: {detail}',
  'voice.title.unsupported': 'Voice not supported — requires WebKit/Chrome',
  'voice.notice.unsupported': 'Talk mode needs speech recognition, which this webview does not provide. Typing still works.',
  'voice.notice.dismiss': 'Dismiss this voice warning',
  'voice.filler_ack': 'Done — the results are on screen.',

  // ── Thinking / progress ───────────────────────────────────────────────
  'thinking.1': 'Thinking...',
  'thinking.2': 'Thinking deeply...',
  'thinking.3': 'Searching services...',
  'thinking.4': 'Still working on it...',
  'thinking.5': 'Processing multiple sources...',

  // ── Model picker dialog ───────────────────────────────────────────────
  'modelpicker.title': 'Choose a model',
  'modelpicker.search': 'Search models…',
  'modelpicker.auto_desc': 'Let Astral pick the best available model',
  'modelpicker.quota': 'Quota',
  'modelpicker.no_match': 'No models match "{query}".',
  'modelpicker.none_enabled': 'No models enabled yet. Add a key and pick models in Settings → API Keys.',

  // ── Chat Panel ────────────────────────────────────────────────────────
  'chat.title': 'Chat',
  'chat.empty': 'No messages',
  'chat.thinking': 'Thinking',
  'chat.greeting.short': "Hey! I'm Astral. What can I find for you?",
  'chat.greeting.fallback': "Hey! I'm Astral, your AI agent. Tell me what you're looking for!",
  'chat.resize': 'Resize chat panel',
  'chat.clear': 'Clear chat',
  'chat.hide': 'Hide chat',
  'chat.try_asking': 'Try asking',
  'chat.usage.tok': '{count} tok',
  'chat.usage.tokens': '{count} tokens',
  // Shown next to the model that answered when it is NOT the model the user
  // picked. Deliberately blunt and deliberately short: it sits in a 9px footer
  // and its whole job is to stop the reader attributing this answer to their
  // own choice.
  'chat.usage.substituted': 'not {model}',
  'chat.usage.substituted_tip': 'You picked {chosen}, but this turn was answered by {actual}. Astral\'s free tier runs on Astral\'s own models; add your own provider key in Settings → API Keys and every turn, web searches included, runs on the model you picked.',
  'chat.usage.byok_fallback': 'keychain',
  'chat.usage.byok_fallback_tip': 'Your own provider key could not be read from this machine\'s keychain, so Astral answered on its free tier instead. Nothing is wrong with the key itself — the keychain was unavailable (a locked login keyring, or a Linux session with no secret service).',
  'chat.usage.services_one': '1 service',
  'chat.usage.services': '{count} services',
  'chat.usage.results_one': '1 result',
  'chat.usage.results': '{count} results',
  'chat.usage.pages_one': '1 page crawled',
  'chat.usage.pages': '{count} pages crawled',
  'chat.usage.searches_one': '1 search',
  'chat.usage.searches': '{count} searches',
  'chat.usage.reopen': 'reopen',
  'chat.usage.reopen_tip': 'Run that query again and reopen its panels',

  // Result summaries. Each is a whole sentence; `.and` is only a list joiner.
  // `found*` deliberately end unterminated so a `tip.*` clause or a full stop
  // can close them.
  'chat.summary.and': ' and ',
  'chat.summary.none': "I checked {services} but couldn't find anything matching that. Try rephrasing or I can search other services!",
  'chat.summary.found_one': 'Here you go! I found 1 result on {services}. Check out the panels on the left',
  'chat.summary.found': 'Here you go! I found {count} results on {services}. Check out the panels on the left',
  'chat.summary.found_many': 'Great news! I found {count} results on {services}. Check out the panels on the left',
  'chat.summary.tip.market': ' — want me to check Market for prices too?',
  'chat.summary.tip.herald': ' — I can also search Herald for reviews if you want.',
  'chat.summary.tip.stream': ' — want me to find related videos on Stream?',
  'chat.summary.tip.zinc': ' — I can also check Zinc for recent payments.',

  // ── Thought trace phases ──────────────────────────────────────────────
  'phase.identify': 'Identifying intent',
  'phase.discover': 'Discovering UADP services',
  'phase.probing': 'Probing services',
  'phase.found_one': 'Found 1 UADP service',
  'phase.found': 'Found {count} UADP services',
  'phase.searching': 'Searching {services}',
  'phase.parsed_one': 'Parsed 1 item',
  'phase.parsed': 'Parsed {count} items',
  'phase.synthesize': 'Synthesizing response',
  'phase.error': 'Error',

  // ── Example query chips ───────────────────────────────────────────────
  'example.stream.label': 'Videos',
  'example.stream.query': 'videos about macbook pro',
  'example.herald.label': 'News & blogs',
  'example.herald.query': 'blogs about ai regulation',
  'example.market.label': 'Shopping',
  'example.market.query': 'buy a new macbook pro',
  'example.lyra.label': 'Music',
  'example.lyra.query': 'playlist of chill music for coding',
  'example.nova.label': 'Social',
  'example.nova.query': 'trending tweets about react',
  'example.orbit.label': 'Banking',
  'example.orbit.query': 'show me my bank balance',
  'example.echo.label': 'Email',
  'example.echo.query': 'check my email inbox',
  'example.atlas.label': 'Calendar',
  'example.atlas.query': 'events on my calendar this week',
  'example.flame.label': 'Food',
  'example.flame.query': 'food delivery restaurants near me',
  'example.compass.label': 'Maps',
  'example.compass.query': 'directions to downtown',

  // ── Canvas ────────────────────────────────────────────────────────────
  'canvas.hello': 'Hello.',
  // Two subtitles, one per state of TALK_MODE_ENABLED (lib/features.ts).
  // The first one points at the mic button, so it may only be shown when
  // that button is on screen; `.typed` is the wording for a release that
  // withholds the conversational loop. Both are kept translated so turning
  // the loop back on is one constant and not a trip through the dictionaries.
  'canvas.subtitle': 'Tell me what you want to see or activate the microphone.',
  'canvas.subtitle.typed': 'Tell me what you want to see.',
  // Shown when Demo Mode is off, so there are no example accounts to fetch
  // from. It was an English literal in `Canvas.tsx` until the tour started
  // being screenshotted over it in Spanish.
  'canvas.subtitle.ready': 'Astral is ready. Ask for anything, or turn on Demo Mode in Settings to see example accounts.',

  // ── Floating Panel ────────────────────────────────────────────────────
  'panel.balance': 'Total balance',
  'panel.movements': 'Recent movements',
  'panel.clear': 'clear',

  // ── Note / Todo assistant ─────────────────────────────────────────────
  'note.title.note': 'Create Note',
  'note.title.todo': 'Create Todo',
  'note.from': 'from {source}',
  'note.quick': 'Quick:',
  'note.selected_text': 'Selected text',
  'note.placeholder.note': 'Or tell AI what to do with this note...',
  'note.placeholder.todo': 'Or tell AI what to do with this task...',
  'note.processing.note': 'AI is processing your note...',
  'note.processing.todo': 'AI is processing your task...',
  'note.action.just_save': 'Just save',
  'note.action.deadline': 'Add deadline & priority',
  'note.action.reminder': 'Create reminder',
  'note.action.format': 'Format & enhance',
  'note.action.summarize': 'Summarize',
  'note.close': 'Close without saving — Esc',
  'note.ask': 'Send the instruction — Enter',
  'note.tip.just_save': 'Store it as-is, without the AI',
  'note.tip.deadline': 'Let the AI add a priority and a date',
  'note.tip.reminder': 'Let the AI draft a reminder for you',
  'note.tip.format': 'Let the AI restructure and tidy the text',
  'note.tip.summarize': 'Let the AI condense it into bullets',
  'note.prompt.plain_text_suffix': 'Respond in plain text/markdown for a human to read — do not output JSON or code blocks.',
  'note.prompt.deadline': 'Turn this into a clear task with priority (high/medium/low) and a specific deadline, written as a short paragraph.',
  'note.prompt.reminder_todo': 'Write a short friendly reminder message for this task, suggesting the best time to do it.',
  'note.prompt.reminder_note': 'Write a short friendly reminder message based on this note — what to follow up on and when.',
  'note.prompt.format': 'Format this note nicely with a clear title, key takeaways, and structured sections.',
  'note.prompt.summarize': 'Summarize this text into 2-3 concise bullet points.',

  // ── Settings ──────────────────────────────────────────────────────────
  'settings.title': 'Settings',
  'settings.close': 'Close settings',
  'settings.tab.general': 'General',
  'settings.tab.general_tip': 'Language, voice and appearance',
  'settings.tab.keys': 'API Keys',
  'settings.tab.keys_tip': 'Bring your own model provider keys',
  'settings.tab.services': 'Services',
  'settings.tab.services_tip': 'The UADP services discovery has found, and what each one needs',
  'settings.services.search_placeholder': 'Search services…',
  'settings.services.refresh': 'Refresh',
  'settings.general.title': 'General',
  'settings.general.subtitle': 'Application-wide preferences.',
  'settings.language.title': 'Language',
  'settings.language.desc': 'Sets the interface language, what Astral listens for, and the voice it replies in.',
  'settings.demo.title': 'Demo Mode',
  'settings.demo.desc': 'See Astral with example accounts connected (social feeds, bank, email). Turn off to use only public web tools.',
  'settings.demo.on_hint': 'Connect the example accounts',
  'settings.demo.off_hint': 'Go back to public web tools only',

  // ââ Settings â General â Version & updates ââââââââââââââââââââââââââââ
  // No dialog on launch, by choice and by constraint: Tauri 2 has no built-in
  // update prompt, and a modal every time you open an app is how people learn
  // to dismiss modals. The offer lives here, beside the version number, where
  // "what am I running and is there a newer one" is one glance.
  'settings.update.title': 'Version',
  'settings.update.current': 'You are running Astral {version}.',
  'settings.update.unknown': 'Checking which version you are running…',
  'settings.update.checking': 'Checking for updates…',
  'settings.update.up_to_date': 'This is the latest version.',
  'settings.update.available': 'Astral {version} is available.',
  'settings.update.unsupported': 'This copy of Astral is updated by whatever installed it — your package manager, or a fresh download from the website.',
  'settings.update.failed': 'Could not reach the update server. You can keep using Astral; try again later.',
  'settings.update.check': 'Check for updates',
  'settings.update.check_hint': 'Ask the release server whether a newer version exists',
  'settings.update.install': 'Update now',
  'settings.update.install_hint': 'Download, verify and install {version}, then restart Astral',
  'settings.update.downloading': 'Downloading {progress}…',
  'settings.update.installing': 'Installing — Astral will restart…',
  'settings.update.released': 'Released {date}',
  'settings.update.restart_note': 'Astral restarts itself once the update is in place.',
  'settings.update.privileges_note': 'Your system will ask for your password to install this update.',
  'topbar.update_available': 'Astral {version} is available — open Settings to install it',

  // ── Settings → API Keys (BYOK) ────────────────────────────────────────
  'byok.title': 'API Keys (BYOK)',
  'byok.subtitle': 'Bring your own LLM provider keys. Astral bypasses its server-side pool and calls your chosen provider directly.',
  'byok.security': "Your keys are stored in your device's secure keychain (macOS Keychain / Windows Credential Manager / Linux libsecret). They never leave your computer — not even Astral's servers can see them.",
  'byok.footer': 'Keys are encrypted at rest. Astral never transmits them to any server.',
  'byok.provider_label': 'Provider',
  'byok.option.configured_suffix': ' — Configured',
  'byok.configured': 'Configured',
  'byok.not_configured': 'Not configured',
  'byok.enabled': 'Enabled',
  'byok.disabled': 'Disabled',
  'byok.toggle.enable': 'Enable {provider}',
  'byok.toggle.disable': 'Disable {provider}',
  'byok.toggle.enable_hint': 'Enable — show its models again',
  'byok.toggle.disable_hint': 'Disable — hides its models, keeps the key',
  'byok.key.placeholder': 'Paste your key...',
  'byok.key.show': 'Show key',
  'byok.save_hint': 'Store the key in your OS keychain',
  'byok.delete_hint': 'Erase the {provider} key from this device',
  'byok.key.hide': 'Hide key',
  'byok.test': 'Test',
  'byok.test.ok': 'OK',
  'byok.test.failed': 'Failed',
  'byok.test.pending': 'Testing…',
  'byok.test.with_model': 'Test with {model}',
  'byok.test.need_key': 'Save a key first',
  'byok.test.bad_shape': 'Unexpected response shape.',
  'byok.test.no_choices': 'No choices in response.',
  'byok.provider.groq.desc': 'Ultra-fast inference via GroqCloud.',
  'byok.provider.cerebras.desc': 'Wafer-scale AI chips, extremely low latency.',
  'byok.provider.gemini.desc': 'Google DeepMind multimodal models.',
  'byok.provider.openai.desc': 'GPT-4o and GPT-4o-mini.',
  'byok.provider.mistral.desc': 'Open-weight models from Mistral AI.',
  'byok.provider.deepseek.desc': 'Cost-efficient reasoning & chat models.',
  'byok.provider.xai.desc': 'Grok models from xAI.',
  'byok.provider.openrouter.desc': 'Unified API routing to 200+ models.',
  'byok.provider.anthropic.desc': 'Claude 3/4 family — Haiku, Sonnet, Opus.',
  'byok.provider.nvidia.desc': 'Hosted inference on NVIDIA hardware (enterprise).',

  // ── Settings → OpenRouter model picker ────────────────────────────────
  'orpicker.title': 'Models shown in the picker',
  'orpicker.selected': '{count} selected',
  'orpicker.search': 'Search models (e.g. claude, gpt, llama)...',
  'orpicker.loading': 'Loading OpenRouter catalog…',
  'orpicker.offline': "Couldn't reach OpenRouter — showing the default list instead.",
  'orpicker.save': 'Save selection',
  'orpicker.save_tip': 'Add these models to your picker',
  'orpicker.add_tip': 'Add {model} to your picker',
  'orpicker.remove_tip': 'Remove {model} from your picker',

  // ── Welcome Dialog ────────────────────────────────────────────────────
  'welcome.title': 'Welcome to Astral',
  'welcome.subtitle': 'The AI-agent browser that puts you in control of your data.',
  'welcome.intro': 'Astral is not a traditional browser. Instead of rendering websites, your AI agent connects directly to services and shows you exactly what you need — in the format you choose.',
  'welcome.card.uadp': 'UADP Protocol',
  'welcome.card.agent': 'AI Agent',
  'welcome.card.passkeys': 'Passkeys',
  'welcome.card.data': 'Your Data',
  'welcome.uadp_desc': 'Services send structured data instead of HTML. Faster, lighter, no ads.',
  'welcome.agent_desc': 'Tell Astral what you want in natural language. The agent handles the rest.',
  'welcome.passkey_desc': 'Your identity is secured by hardware passkeys. No passwords ever leave your device.',
  'welcome.data_desc': 'You own the interface. Customize how every service looks and behaves.',

  'welcome.feature.discover.title': 'Discover Services',
  'welcome.feature.discover.desc': 'Ask Astral to connect to any service. It discovers UADP endpoints automatically.',
  'welcome.feature.discover.example': '"show me my YouTube subscriptions"',
  'welcome.feature.finance.title': 'Banking & Finance',
  'welcome.feature.finance.desc': 'View transactions, balances, and spending across all your accounts in one place.',
  'welcome.feature.finance.example': '"show me my bank transactions from this week"',
  'welcome.feature.shopping.title': 'Shopping & Commerce',
  'welcome.feature.shopping.desc': 'Search products, compare prices, and track orders across marketplaces.',
  'welcome.feature.shopping.example': '"find wireless headphones under $100"',
  'welcome.feature.news.title': 'News & Articles',
  'welcome.feature.news.desc': 'Get clean articles without ads, popups, or cookie banners.',
  'welcome.feature.news.example': '"what are today\'s top tech headlines?"',
  'welcome.feature.music.title': 'Music & Streaming',
  'welcome.feature.music.desc': 'Control your music, browse playlists, and discover new content.',
  'welcome.feature.music.example': '"play my favorite playlist"',
  'welcome.feature.privacy.title': 'Privacy First',
  'welcome.feature.privacy.desc': 'All auth happens locally via hardware passkeys. No data is shared between services.',

  'welcome.try_intro': 'Try asking Astral something. Click any suggestion or type your own in the input bar below.',
  'welcome.try_tooltip': 'Send this to Astral and close the guide',
  'welcome.step_dot': 'Go to step {n}',
  'welcome.try.1': 'Show me trending videos on YouTube',
  'welcome.try.2': 'What are my recent bank transactions?',
  'welcome.try.3': 'Find headphones under $50 on Amazon',
  'welcome.try.4': 'Show me today\'s top news',

  'welcome.skip': 'Skip',
  'welcome.back': 'Back',
  'welcome.next': 'Next',
  'welcome.start': 'Get Started',
  'welcome.help_tooltip': 'Help & Guide',
  'welcome.tour': 'Take the tour',
  'welcome.tour_tip': 'A guided walk through the app, one control at a time',
  'welcome.offline_notice':
    'Astral could not reach astral.perseusoft.tech, so it could not open its own page to show you. Everything else works — this only means the canvas behind this dialog is empty.',
  'welcome.offline_retry': 'Try again',
  'welcome.offline_retry_tip': 'Ask astral.perseusoft.tech for its home page again',

  // ── Guided tour ────────────────────────────────────────
  // One step per surface the shell actually has. The bodies say what a control
  // does and what it costs — never "click here". Keep them under about 240
  // characters: the bubble is 360px wide and has to survive a 320px window.
  'tour.progress': 'Step {n} of {total}',
  'tour.next': 'Next',
  'tour.next_tip': 'Go to the next part of the app',
  'tour.back': 'Back',
  'tour.back_tip': 'Go back to the previous step',
  'tour.done': 'Done',
  'tour.done_tip': 'Finish the tour',
  'tour.skip': 'Skip',
  'tour.skip_tip': 'Leave the tour. You can start it again from the welcome screen.',
  'tour.close': 'Close the tour',
  'tour.demo_tip': 'Astral does this now, for real — nothing here is a simulation',

  'tour.panel.title': 'A website, arriving as data',
  'tour.panel.body':
    'This is astral.perseusoft.tech. Astral did not load its HTML: it read the site’s UADP manifest, asked for the page the site calls home, and drew the answer itself. The header names the publisher, and the colours are the ones that publisher declared.',
  'tour.panel_chrome.title': 'What you can do to a panel',
  'tour.panel_chrome.body':
    'Drag it by this bar, resize it from the bottom corner, filter what is in it, ask the service for a fresh copy, or open the inspector to read the raw UADP it arrived as. Closing it puts it in the workspace rather than destroying it.',
  'tour.ask.title': 'Ask for what you want',
  'tour.ask.body':
    'Type it in your own words. There is no address to choose and no site to pick first — the agent decides which services can answer and fetches from them. The sparkle on the left holds examples.',
  'tour.ask.demo': 'Ask it for me',
  'tour.ask.demo_query': 'What is Astral and how does it work?',
  'tour.mode.title': 'UADP, or the open web',
  'tour.mode.body':
    'On UADP, Astral asks services that speak the protocol and gets structured data back. On Web, it searches ordinary pages and reads them for you. The send button takes the colour of whichever is active.',
  'tour.model.title': 'Which model answers',
  'tour.model.body':
    'Auto picks a provider that is up. Open this to choose one yourself, or add your own key in Settings — your keys are kept in your device’s keychain and are never sent to our servers.',
  'tour.voice.title': 'Speak instead of typing',
  'tour.voice.body':
    'Press the microphone and talk. Astral listens, answers out loud, and keeps listening until you turn it off.',
  'tour.url.title': 'A real address still works',
  'tour.url.body':
    'Astral is a browser too. Type a URL here — ⌘L from anywhere — and the page opens in its own panel. An article can then be re-read in agentic mode, which turns it into structured data like everything else.',
  'tour.url.demo': 'Open the address bar',
  'tour.chat.title': 'The conversation',
  'tour.chat.body':
    'Every question and answer lands here, with the steps the agent took and what the turn cost in tokens. Hide it and it becomes a bubble you can bring back whenever you want it.',
  'tour.workspace.title': 'Your workspace',
  'tour.workspace.body':
    'Everything you have opened lives here: panels you closed, notes, to-dos, and anything you copied out of a panel. Closing a panel never loses it.',
  'tour.workspace.demo': 'Open the workspace',
  'tour.cart.title': 'One cart, every shop',
  'tour.cart.body':
    'Ask Astral to find something and add it, and it lands here — from any service that sells, in one list instead of one tab each.',
  'tour.cart.demo': 'Open the cart',
  'tour.notifications.title': 'Notifications',
  'tour.notifications.body':
    'Deliveries, payments, messages and alerts from the services you connect, gathered in one place. Open one and it opens in full, here.',
  'tour.notifications.demo': 'Open notifications',
  'tour.theme.title': 'Light or dark',
  'tour.theme.body':
    'One press switches the whole app. A service’s own colours come with it: Astral adjusts them until they are readable on either background, and says in the panel that it did.',
  'tour.theme.demo': 'Switch it now',
  'tour.settings.title': 'Settings',
  'tour.settings.body':
    'Your language, how much of a service’s own appearance you let through, whether anything is allowed to move, when content may be machine-translated, and your own provider keys.',
  'tour.settings.demo': 'Open settings',
  'tour.help.title': 'That is the tour',
  'tour.help.body':
    'This guide lives behind the question mark, up here. Open it whenever you like — the welcome screen has a button that starts this tour again.',

  // ── Selection actions (canvas + synthesis bars, text toolbar) ─────────
  // These live in tight pill rows — keep every translation to one or two words.
  'action.summarize': 'Summarize',
  'action.compare': 'Compare',
  'action.join': 'Join',
  'action.merge': 'Merge',
  'action.chart': 'Chart',
  'action.translate': 'Translate',
  'action.speech': 'Speech',
  'action.ask': 'Ask',
  'action.ask_agent': 'Ask agent',
  'action.create_doc': 'Create Doc',
  'action.ask.prompt': 'What do you want to know about the selected items?',
  'action.summarize_tip': 'One short summary of everything selected',
  'action.compare_tip': 'Line the selected items up side by side',
  'action.join_tip': 'Merge the selection into a single panel',
  'action.merge_tip': 'Merge the selection into a single panel',
  'action.chart_tip': 'Plot the numbers in the selection',
  'action.translate_tip': 'Translate the selection into your language',
  'action.speech_tip': 'Read the selection out loud',
  'action.ask_tip': 'Ask your own question about the selection',
  'action.ask_agent_tip': 'Ask your own question about the selection',
  'action.create_doc_tip': 'Build one note with all the sources cited',
  'synthesis.prefill': 'Using the selected data ({ids}):',

  'selection.copy': 'Copy',
  'selection.copied': 'Copied',
  'selection.note': 'Note',
  'selection.todo': 'Todo',
  'selection.ask_ai': 'Ask AI',
  'selection.select': 'Select',
  'selection.selected': 'Selected',
  'selection.deselect': 'Deselect',
  'selection.add': 'Add to selection',
  'selection.select_for_ai': 'Select for AI action',
  'selection.copy_tip': 'Copy the highlighted text',
  'selection.note_tip': 'Save the highlighted text as a note',
  'selection.todo_tip': 'Turn the highlighted text into a task',
  'selection.ask_ai_tip': 'Ask Astral about the highlighted text',

  // ── Generated research document ───────────────────────────────────────
  'doc.title': 'Research Document',
  'doc.note_title': 'Research: {count} sources',
  'doc.sources_compiled': '{count} sources compiled',
  'doc.source': 'Source: {source}',
  'doc.multi_source': 'Multi-source',

  // ── Panel chrome ──────────────────────────────────────────────────────
  'panel.search': 'Search',
  'panel.filter': 'Filter results...',
  'panel.minimize': 'Minimize panel',
  'panel.restore': 'Restore panel',
  'panel.expand': 'Expand panel',
  'panel.expand_fullscreen': 'Expand to fullscreen',
  'panel.close_to_sidebar': 'Close to sidebar',
  'panel.open_in_new': 'Open in new panel',
  'panel.drop_to_merge': 'Drop to merge',
  'panel.no_results': 'No results for "{query}"',
  'panel.ask_astral_search': 'Ask Astral to search for "{query}" →',
  'panel.search_tip': 'Filter what this panel already loaded',
  'panel.search_close': 'Close the filter',
  'panel.clear_filter': 'Clear the filter text',
  'panel.ask_astral_tip': 'Run a fresh search instead of filtering',

  // ── Arranging the canvas (the panel's green-button menu) ──────────────
  // Deliberately the same vocabulary macOS uses, because that is where users
  // learned it. "Fill & Arrange" items divide the whole canvas; "Move & Resize"
  // items move only the panel the menu was opened on.
  'arrange.menu': 'Arrange',
  'arrange.menu_tip': 'Divide the canvas, or send this panel to one side',
  'arrange.group.move': 'Move & Resize',
  'arrange.group.fill': 'Fill & Arrange',
  'arrange.group.undo': 'Last change',
  'arrange.undo': 'Undo arrangement',
  'arrange.unavailable': 'Not enough room at this window size',
  'arrange.target.left': 'Left Half',
  'arrange.target.right': 'Right Half',
  'arrange.target.top': 'Top Half',
  'arrange.target.bottom': 'Bottom Half',
  'arrange.target.top_left': 'Top Left',
  'arrange.target.top_right': 'Top Right',
  'arrange.target.bottom_left': 'Bottom Left',
  'arrange.target.bottom_right': 'Bottom Right',
  'arrange.target.fill': 'Fill Canvas',
  'arrange.target.left_third': 'Left Third',
  'arrange.target.centre_third': 'Centre Third',
  'arrange.target.right_third': 'Right Third',
  'arrange.layout.fill': 'One Panel',
  'arrange.layout.two_up': 'Two Side by Side',
  'arrange.layout.stacked_two': 'Two Stacked',
  'arrange.layout.three_up': 'Three Side by Side',
  'arrange.layout.focus_left': 'One Large, Two Small',
  'arrange.layout.quadrants': 'Four Quarters',

  // ── Dragging text into the chat ───────────────────────────────────────
  'chat.drop.title': 'Ask Astral about this',
  'chat.drop.hint': 'Dropped text is kept as context — then type your question',

  // ── A web panel restored from an older session ────────────────────────
  // The iframe that drew these is gone and nothing creates one any more, so
  // these four lines exist for a panel a previous build saved. An empty frame
  // would be a bug report; this is what happened and how to get the page back.
  'panel.legacy_webview.title': 'This web panel is no longer drawn here',
  'panel.legacy_webview.body':
    'Astral used to show web pages in a frame inside the panel. Web pages now open in a real browser tab, which renders them properly and keeps them out of Astral’s own window.',
  'panel.legacy_webview.open': 'Open it in a browser tab',
  'panel.legacy_webview.open_hint': 'Open this page in a browser tab and close this panel',

  // ── Synthesis panel ───────────────────────────────────────────────────
  'synthesis.summary': 'Summary',
  'synthesis.comparison': 'Comparison',
  'synthesis.combined': 'Combined',
  'synthesis.voice': 'Voice',
  'synthesis.thinking': 'Thinking…',
  'synthesis.failed': 'Failed',
  'synthesis.interrupted': 'Interrupted — Astral closed while this was still being written.',
  'synthesis.sources_one': '1 source',
  'synthesis.sources': '{count} sources',
  'synthesis.words': '{count} words',
  'synthesis.sources_label': 'Sources',
  'synthesis.source': 'Source',
  'synthesis.open': 'Open {title}',
  'synthesis.listen': 'Listen',
  'synthesis.listen_tip': 'Read this answer out loud',
  'synthesis.stop_tip': 'Stop reading',
  'synthesis.playing': 'Playing…',
  'synthesis.played': 'Played',
  'synthesis.voices.edge': '★ Edge Neural (recommended)',
  'synthesis.voices.system': 'System voices',

  // ── Video ─────────────────────────────────────────────────────────────
  'video.views': '{count} views',
  'video.preview_only': 'Preview only',
  'video.close_player': 'Close the player',
  'video.play_here': 'Play it right here',
  'video.select_tip': 'Load this video in the player',
  'video.player_starting': 'Starting the player…',
  'video.player_unavailable': 'Astral could not start the local player YouTube needs. The video is fine — open it on YouTube, and restarting Astral usually brings the player back.',
  'video.open_on_youtube': 'Open on YouTube',

  // ── Finance ───────────────────────────────────────────────────────────
  'finance.tab.overview': 'Overview',
  'finance.tab.transactions': 'Transactions',
  'finance.tab.analytics': 'Analytics',
  'finance.show_amounts': 'Show amounts',
  'finance.hide_amounts': 'Hide amounts',
  'finance.account': 'Account',
  'finance.transaction': 'Transaction',
  'finance.no_transactions': 'No transactions',
  'finance.income': 'Income',
  'finance.spending': 'Spending',
  'finance.total_income': 'Total Income',
  'finance.total_spending': 'Total Spending',
  'finance.net': 'Net',
  'finance.recent': 'Recent',
  'finance.spending_trend': 'Spending trend',
  'finance.daily_spending': 'Daily spending',
  'finance.by_category': 'Spending by category',
  'finance.tx_count': '{count} transactions',
  'finance.view_all': 'View all {count} transactions →',
  'finance.ask_analysis': 'Ask Astral for expense analysis',
  'finance.ask_analysis_tip': 'Send your spending to Astral for a breakdown',
  'finance.tab.overview_tip': 'Balance and the latest movements',
  'finance.tab.transactions_tip': 'Every movement, in full',
  'finance.tab.analytics_tip': 'Spending by category and by day',
  'finance.view_all_tip': 'Jump to the full transaction list',
  'finance.analysis_query': 'analyze my recent spending and give me a financial summary',

  // ── Social ────────────────────────────────────────────────────────────
  'social.showing_posts': 'Showing {count} posts',
  'social.thread_replies': 'Thread · {count} replies',
  'social.back_tip': 'Back to the feed',
  'social.open_post': 'Open this post',
  'social.carousel_dot': 'Go to image {n}',
  'social.expand_tip': 'Show the rest of this post',
  'social.collapse_tip': 'Shorten this post again',
  'social.eng.likes': 'Likes',
  'social.eng.replies': 'Open the replies',
  'social.eng.reposts': 'Reposts',
  'social.eng.bookmarks': 'Bookmarks',
  'social.eng.views': 'Views',
  'social.loading_replies': 'Loading replies...',
  'social.no_replies': 'No replies yet',
  'social.part_of_thread': 'Part of a thread',
  'social.replies': 'Replies',

  // ── Pulse (photo/video feed) ──────────────────────────────────────────
  'pulse.reel': 'Reel',
  'pulse.video': 'Video',
  'pulse.user': 'user',

  // ── Product ───────────────────────────────────────────────────────────
  'product.back': '← Back to products',
  'product.by': 'by {brand}',
  'product.reviews': '({count} reviews)',
  'product.in_stock': 'In Stock',
  'product.out_of_stock': 'Out of Stock',
  'product.add_to_cart': 'Add to Cart',
  'product.quick_add': '+ Add to Cart',
  'product.quick_add_tip': 'Add one to the cart without opening it',
  'product.back_tip': 'Back to the product grid',
  'product.open_tip': 'See the full product',
  'product.view_image': 'Show image {n}',
  'product.add_to_cart_tip': 'Put this in your cart',
  'product.unavailable_tip': 'Out of stock right now',
  'product.unavailable': 'Unavailable',
  'product.about': 'About this item',
  'product.specs': 'Specifications',

  // ── Conversation panel (messaging services) ───────────────────────────
  'chatpanel.type_message': 'Type a message...',
  'chatpanel.send_tip': 'Send the message — Enter',
  'chatpanel.members': '{count} members',
  'chatpanel.loading': 'Loading messages...',
  'chatpanel.no_messages': 'No messages loaded',
  'chatpanel.no_matches': 'No chats matching "{query}"',

  // ── Rides ─────────────────────────────────────────────────────────────
  'rides.back': 'Back to rides',
  'rides.open_tip': 'See the trip details',
  'music.shuffle_on': 'Shuffle the queue',
  'music.shuffle_off': 'Play in order again',
  'music.repeat_all': 'Repeat the whole queue',
  'music.repeat_one': 'Repeat this track',
  'music.repeat_off': 'Stop repeating',
  'music.seek': 'Click to jump to a point',
  'music.play_track': 'Play this track',
  'chatlayout.open_conv': 'Open this conversation',
  'chatlayout.send_tip': 'Send the message — Enter',
  'chatlayout.back': 'Back to the conversations',
  'rides.pickup': 'Pickup',
  'rides.dropoff': 'Dropoff',
  'rides.fare': 'Fare',
  'rides.distance': 'Distance',
  'rides.duration': 'Duration',

  // ── Food delivery ─────────────────────────────────────────────────────
  'food.tab.restaurants': 'Restaurants',
  'food.tab.orders': 'Orders',
  'food.back': 'Back to the restaurants',
  'food.open_tip': 'See the menu',
  'food.add_dish': 'Add {dish} to the cart',
  'food.tab.restaurants_tip': 'Browse places to order from',
  'food.tab.orders_tip': 'Your past and active orders',
  'food.loading_menu': 'Loading menu...',
  'food.no_menu': 'Menu not available — try ordering from the restaurant directly',
  'food.no_matches': 'No restaurants matching "{query}"',
  'food.no_orders': 'No past orders',

  // ── Calendar ──────────────────────────────────────────────────────────
  'calendar.view.month': 'month',
  'calendar.view.week': 'week',
  'calendar.view.day': 'day',
  'calendar.view.list': 'list',
  'calendar.view.month_tip': 'A whole month at a glance',
  'calendar.view.week_tip': 'The current week, day by day',
  'calendar.view.day_tip': 'A single day in detail',
  'calendar.view.list_tip': 'Every upcoming event in one list',
  'calendar.today_tip': 'Jump back to today',
  'calendar.prev_month': 'Previous month',
  'calendar.next_month': 'Next month',
  'calendar.prev_day': 'Previous day',
  'calendar.next_day': 'Next day',
  'calendar.open_day': 'Open this day',
  'calendar.today': 'Today',
  'calendar.no_events': 'No events',
  'calendar.no_events_day': 'No events for this day',
  'calendar.no_events_found': 'No events found',
  'calendar.dow.su': 'Su',
  'calendar.dow.mo': 'Mo',
  'calendar.dow.tu': 'Tu',
  'calendar.dow.we': 'We',
  'calendar.dow.th': 'Th',
  'calendar.dow.fr': 'Fr',
  'calendar.dow.sa': 'Sa',

  // ── Email ─────────────────────────────────────────────────────────────
  'email.inbox': 'Inbox',
  'email.reply': 'Reply',
  'email.forward': 'Forward',
  'email.back_tip': 'Back to the inbox',
  'email.open_tip': 'Read this message',
  'email.reply_tip': 'Answer the sender',
  'email.forward_tip': 'Send this on to someone else',
  'email.no_content': 'No content',

  // ── Media (film/series) ───────────────────────────────────────────────
  'media.play': 'Play',
  'media.my_list': 'My List',
  'media.back_tip': 'Back to the catalogue',
  'media.open_tip': 'See the details',
  'media.play_tip': 'Start watching',
  'media.my_list_tip': 'Save it for later',
  'media.more_like_this': 'More Like This',
  'media.more_genre': 'More {genre}',

  // ── Article reader ────────────────────────────────────────────────────
  'article.open_original': 'Open original',
  'article.untitled': 'Article',

  // ── Note editor panel ─────────────────────────────────────────────────
  'noteeditor.badge.note': 'Note',
  'noteeditor.badge.todo': 'Todo',
  'noteeditor.done': 'Done',
  'noteeditor.mark_done': 'Mark done',
  'noteeditor.empty': 'Empty note',
  'noteeditor.export_pdf': 'Export as PDF',
  'noteeditor.export_docx': 'Export as Word',
  'noteeditor.ai_response': 'AI Response',
  'noteeditor.ai_thinking': 'AI thinking...',
  'noteeditor.ai_placeholder': 'Translate, summarize, expand, rewrite...',
  'noteeditor.ai_unreachable': 'Error: could not reach AI',
  'noteeditor.replace': 'Replace note',
  'noteeditor.append': 'Append below',
  'noteeditor.edit_tip': 'Edit the text of this note',
  'noteeditor.save_tip': 'Save the changes — ⌘Enter',
  'noteeditor.delete_tip': 'Delete this note for good',
  'noteeditor.replace_tip': 'Swap the note for this answer',
  'noteeditor.append_tip': 'Add this answer under the note',
  'noteeditor.copy_tip': 'Copy the answer to the clipboard',
  'noteeditor.dismiss_tip': 'Discard the answer, keep the note',
  'detail.back_tip': 'Back to the list',
  'detail.summarize_tip': 'Condense this into a few lines',
  'article.source_tip': 'Open the original page in your browser',

  // ── Chart view ────────────────────────────────────────────────────────
  'chart.untitled': 'Chart',
  'chart.type.bar': 'Bar chart',
  'chart.type.line': 'Line chart',
  'chart.type.pie': 'Pie chart',
  'chart.type.doughnut': 'Doughnut chart',
  'chart.export': 'Export',
  'chart.export_as': 'Export as {format}',
  'chart.send_tip': 'Redraw the chart with this instruction — Enter',
  'chart.csv_label_column': 'Label',
  'chart.chat_placeholder': 'Modify chart: "add X", "change to line", "remove last"…',
  'chart.updating': 'Updating…',
  'chart.thinking': 'thinking…',
  'chart.add_n': 'Add {count}',
  'chart.add_selected': 'Add {count} selected items',
  'chart.prompt.add_selected': 'Add the selected items to the chart.',
  'chart.updated': 'Updated.',
  'chart.got_it': 'Got it.',
  'chart.got_it_searched': 'Got it. (searched: {query})',
  'chart.failed': 'Failed: {detail}',
  'chart.not_enough_data': 'I couldn\'t find enough data to update the chart (searched for "{query}"). Try rephrasing or giving me more context.',

  // ── Workspace sidebar ─────────────────────────────────────────────────
  'workspace.empty': 'No panels open yet. Ask Astral for something!',
  'workspace.close_sidebar': 'Close the workspace list',
  'workspace.group_collapse': 'Collapse {group}',
  'workspace.group_expand': 'Expand {group}',
  'workspace.focus_panel': 'Bring this panel to the front',
  'workspace.todo_complete': 'Mark as done',
  'workspace.todo_reopen': 'Mark as not done',
  'workspace.open_note': 'Open in an editable panel',
  'workspace.remove_item': 'Delete from the workspace',
  'workspace.restore': 'Restore to canvas',
  'workspace.hide': 'Hide from canvas',
  'workspace.close': 'Close permanently',
  'workspace.notes': 'Notes',
  'workspace.todos': 'Todos',
  'workspace.clipboard': 'Clipboard',
  'workspace.streaming': 'Streaming',
  'workspace.streaming_pause': 'Pause {service}',
  'workspace.streaming_play': 'Play {service}',
  'workspace.click_to_copy': 'Click to copy to clipboard',
  'workspace.hint.note': 'Select text → Note',
  'workspace.hint.todo': 'Select text → Todo',
  'workspace.hint.clipboard': 'Select text → Copy',
  'group.article': 'Articles',
  'group.video': 'Videos',
  'group.music': 'Music',
  'group.social': 'Social',
  'group.finance': 'Finance',
  'group.email': 'Email',
  'group.product': 'Products',
  'group.synthesis': 'AI Results',
  'group.detail': 'Reading',
  'group.calendar': 'Calendar',
  'group.food': 'Food',
  'group.other': 'Other',

  // ── Cart ──────────────────────────────────────────────────────────────
  'cart.aria': 'Shopping cart',
  'cart.title': 'Cart',
  'cart.empty': 'Your cart is empty',
  'cart.items_one': '1 item',
  'cart.items': '{count} items',
  'cart.clear_all': 'Clear all',
  'cart.clear_all_tip': 'Empty the cart across every shop',
  'cart.close': 'Close the cart',
  'cart.checkout_tip': 'Review and pay for these items',
  'cart.decrease': 'Decrease quantity',
  'cart.increase': 'Increase quantity',
  'cart.remove': 'Remove item',
  'cart.subtotal': 'Subtotal',
  'cart.total': 'Total',
  'cart.checkout_one': 'Checkout (1 item)',
  'cart.checkout': 'Checkout ({count} items)',
  'cart.multi_shop': 'Items from {count} different shops',

  // ── Misc surfaces ─────────────────────────────────────────────────────
  'chat.open': 'Open chat',
  'commandbar.placeholder': 'Ask Astral anything... (Ctrl+K)',
  'agent.results_loaded': '↗ {count} result(s) loaded',
  'trace.title': 'Agent thoughts',
  'playground.all_services': 'All services',
  'playground.clear_tip': 'Discard every loaded item',
  'source.native': 'Native UADP — this service implements the protocol directly',
  'source.adapter': 'Adapter — this service is accessed via a scraping adapter',
  'source.derived': 'Derived — Astral read this off the page; the site did not publish it as UADP',
  'source.derived_gateway': 'Derived — Astral read this off the page on its gateway, {age}; the site did not publish it as UADP. The copy may have been made for another reader.',
  'source.age_now': 'just now',
  'source.age_min': '{n} min ago',
  'source.age_hour': '{n} h ago',
  'source.age_day': '{n} d ago',
  'panel.detail': 'Detail',
  'panel.browser': 'Browser',
  'panel.resize': 'Resize panel',
  'panel.drag_resize': 'Drag to resize',

  // ── Asking a service again (panel reload) ─────────────────────────────
  // A panel is what a service said once. These say when it said it, and what
  // happened the last time the user asked for a fresher answer. The failure
  // line deliberately names the time of the content still on screen: "is this
  // old?" needs an answer even when the new answer never arrived.
  'panel.reload': 'Ask again',
  'panel.reload_tip': 'Ask {service} for this again',
  'panel.reload_busy': 'Asking again…',
  'panel.reload_intent': 'Show me “{place}” from {service} again',
  'panel.reload_language_intent': 'Show me “{place}” from {service} in {language}',
  'panel.reload_failed': 'Nothing came back from {service}. You are still reading what it sent at {when}.',
  'panel.reload_failed_detail': '{service} could not answer: {detail}. You are still reading what it sent at {when}.',
  'panel.reload_failed_dismiss': 'Dismiss this notice',

  // ── Agentic render — the moment between a question and a panel ────────
  // The sentences on the product's second-most-seen screen. They say what is
  // actually happening rather than "loading": a question went to an agent, the
  // agent is talking to a service over UADP, and a panel is being composed out
  // of structured objects — not a page being downloaded. Each step is shown
  // only because a transport reported it; nothing here is a timer dressed up
  // as progress.
  'agentic.render.title': 'Agentic rendering',
  'agentic.render.source': 'from the UADP protocol',
  'agentic.render.aria': 'Agentic rendering from the UADP protocol',
  'agentic.step.ask': 'Putting your question to the agent',
  'agentic.step.discover': 'Looking for a UADP service',
  'agentic.step.fetch': 'Fetching structured data over UADP',
  'agentic.step.fetch_service': 'Fetching structured data from {service} over UADP',
  'agentic.step.compose': 'Composing the panel from the objects that came back',
  'agentic.step.state.done': 'done',
  'agentic.step.state.active': 'in progress',
  'agentic.step.state.pending': 'waiting',
  'agentic.failed.title': 'Nothing came back',
  'agentic.failed': 'The turn ended without any data to render. Nothing on your canvas has changed.',
  'agentic.failed_detail': 'The agent could not answer: {detail}. Nothing on your canvas has changed.',
  'agentic.failed_dismiss': 'Dismiss',

  // ── Navigation (§18) ──────────────────────────────────────────────────
  // A service's own map of itself. Every sentence here is Astral's, around
  // labels that are the service's: the menu is a control surface, so the words
  // that explain what a press does must not be paintable by whoever benefits
  // from the press.
  'nav.intent': 'Show me “{place}” from {service}',
  'nav.intent_section': 'Show me “{section}” in “{place}” from {service}',
  'render.nav.button': 'More from this service',
  'render.nav.close': 'Hide the pages of this service',
  'render.nav.button_tip': '{service} publishes {count} more places you can ask for',
  'render.nav.button_tip_one': '{service} publishes one more place you can ask for',
  'render.nav.aria': 'Pages published by {service}',
  'render.nav.title': 'Elsewhere in {service}',
  'render.nav.here': 'You are here',
  'render.nav.here_tip': 'This panel is showing “{place}” from {service}',
  'render.nav.item_tip': 'Ask Astral for “{place}” from {service}',
  'render.nav.item_tip_section': 'Ask Astral for “{section}” in “{place}” from {service}',
  'render.nav.only_in': 'Only in {language}',
  'render.nav.only_in_tip':
    '{service} publishes this page in {language} only. Astral will still ask for it, and can translate it once it arrives.',
  // Said once for the whole bar when every destination is in the same language
  // the reader does not read. Thirteen copies of the same mark is not thirteen
  // warnings, it is a pattern the eye stops resolving.
  'render.nav.only_in_all_tip':
    '{service} publishes every page in this bar in {language} only. Astral will still ask for them, and can translate a page once it arrives.',
  'render.nav.all': 'All {count}',
  'render.nav.all_tip': 'Open Astral’s list of all {count} places {service} publishes',
  'render.nav.asks_agent': 'Choosing a page asks Astral for it, as if you had typed the question yourself.',
  'render.nav.partial': '{service} publishes no map of itself, so this is only what the data it sent points at.',
  // The lockup a service's `theme.brand` asks for. Astral draws the letter
  // itself: the manifest names a logo file, and fetching it would tell the
  // publisher that this device rendered this page, every time it did.
  'render.brand.monogram_tip':
    'Astral draws this initial from {service}’s own name. It does not fetch the publisher’s logo, because that request would report your reading back to them.',
  'render.brand.neutralised_tip':
    'This service calls itself Astral but does not publish from Astral’s domain, so its name is shown as plain text with no logo treatment.',
  'render.links.title': 'More about this',
  'render.links.aria': 'Links {service} published with this item',
  'render.links.rel.detail': 'The full version',
  'render.links.rel.next': 'The next one',
  'render.links.rel.prev': 'The previous one',
  'render.links.rel.related': 'Related',
  'render.links.rel.item': 'One item from here',
  'render.links.rel.alternate': 'In {language}',
  'render.links.rel.canonical': 'Open the web page',
  'render.links.ask_tip': 'Ask Astral for “{place}” from {service}',
  'render.links.external_tip': 'Opens {url} in your browser, outside Astral',

  // A URL out of service data reaches the operating system, not a browser tab.
  // Anything that is not http(s) is refused, and the refusal is shown before
  // the press: a dead control is a bug report, a refused one is a signal.
  'render.link.refused': 'not opened',
  'render.link.refused_scheme_tip':
    'Astral only opens http and https links. This one is “{url}”, which your computer would hand to another application, so Astral does not follow it.',
  'render.link.refused_tip':
    'Astral cannot tell where “{url}” points, so it will not open it. A link has to be a complete web address.',

  // ── Where a link opens ────────────────────────────────────────────────
  // Astral is the browser, so a link does not leave for Safari any more: it
  // either becomes a UADP panel or loads in an Astral browser panel. These are
  // the words that make that choice legible at the moment it is offered.
  'render.web_result.open_tip': 'Read it in Astral, or open it in browser mode',
  'link.choose.title': 'Open this link',
  'link.choose.read': 'Read it in Astral',
  'link.choose.read_desc':
    'Astral extracts the page into a UADP object and renders it as a panel — the text, no layout, no ads, no trackers.',
  'link.choose.browse': 'Open in browser mode',
  'link.choose.browse_desc':
    'The page itself, in an Astral browser panel. A real browser with its own address bar and history.',
  'link.choose.remember': 'Do this from now on',
  'link.choose.remember_hint':
    'Shift-click a link to choose again, or change it in Settings → General.',
  'link.choose.external': 'Open in my system browser',
  'link.choose.external_hint': '({key}-click any link)',
  'link.choose.external_tip':
    'Hands the link to your operating system. Useful for a bank, a sign-in that refuses an embedded browser, or a download. {key}-click any link to come straight here.',
  'synthesis.translation': 'Translation',
  'synthesis.answer': 'Answer',
  'browser.new_tab': 'New Tab',
  'browser.reload': 'Reload',
  'browser.back': 'Back',
  'browser.back_tip': 'Previous page in this panel',
  'browser.forward': 'Forward',
  'browser.forward_tip': 'Next page in this panel',
  'browser.reload_tip': 'Load this page again',
  'browser.devtools': 'DevTools',
  'browser.devtools_tip': 'Open the developer tools for this page',
  'browser.url_placeholder': 'Search Google or type a URL',

  // ── Demo notifications (only shown with Demo Mode on) ─────────────────
  'notif.macbook.title': 'New MacBook Pro M5 available',
  'notif.close': 'Close the notifications',
  'notif.open_detail': 'Open the full notification',
  'notif.macbook.body': 'Market has new listings for the M5 Pro and M5 Max models.',
  'notif.message.title': 'Camila Ruiz sent a message',
  'notif.message.body': 'Hey, are we still meeting tomorrow?',
  'notif.payment.title': 'Payment received',
  'notif.payment.body': 'Salary deposit of $45,000 MXN from TechStartup SA.',
  'notif.news.title': 'Breaking: AI regulation update',
  'notif.news.body': 'Herald: New AI safety framework announced at EU summit.',
  'notif.shipped.title': 'Order shipped',
  'notif.shipped.body': 'Your USB-C hub from Market is on its way.',
  'notif.playlist.title': 'Weekly Discover playlist',
  'notif.playlist.body': 'Lyra created a new personalized playlist for you.',

  // ── UADP inspector ("how is this rendered?") ──────────────────────────
  'inspector.open': 'Understand how we render this',
  'nav.service_filter': 'Show only {service}',
  'nav.service_unfilter': 'Stop filtering by {service}',
  'nav.services_connected': '{count} services connected',
  'agentpanel.collapse': 'Collapse the agent log — Ctrl+J',
  'inspector.close': 'Close inspector',
  'inspector.empty': 'There is no UADP object to inspect here.',
  'inspector.item_of': '{current} of {total}',
  'inspector.prev_item': 'Previous item',
  'inspector.next_item': 'Next item',
  'inspector.truncated': 'Output capped at {lines} lines / {chars} characters.',
  'inspector.sent.title': 'What the service sent',
  'inspector.sent.subtitle': 'The UADP object for this item, exactly as it arrived.',
  'inspector.sent.base': 'Base fields — guaranteed by UADP',
  'inspector.sent.payload': 'Service payload',
  'inspector.sent.ext': 'Extensions — ext.*',
  'inspector.sent.no_ext': 'This object declares no ext.* extensions.',
  'inspector.declared.title': 'Rendering, declared by the service',
  'inspector.declared.subtitle': 'The ai_hints this service publishes in its manifest.',
  'inspector.declared.empty': 'This service declared no rendering hints.',
  'inspector.declared.ignored': 'Read past by this version of Astral',
  'inspector.declared.ignored_note':
    'This build does not read these keys, so it rendered the blocks without them. They may belong to a newer version of the protocol than this client knows. Nothing here is a problem with the service.',
  'inspector.used.title': 'Rendering, used by Astral today',
  'inspector.used.subtitle': 'The built-in ComponentConfig for {type}.',
  'inspector.used.fallback': 'No renderer is registered for this type, so Astral used the fallback config.',
  'inspector.note': 'Astral does not read the declared hints yet — the layout comes from the built-in config above. Honouring them is the direction of travel.',

  // ── Relative time ─────────────────────────────────────────────────────
  'time.just_now': 'just now',
  'time.now': 'now',
  'time.ago_m': '{n}m ago',
  'time.ago_h': '{n}h ago',
  'time.ago_d': '{n}d ago',

  // ── Agent Status ──────────────────────────────────────────────────────
  'status.idle': 'ready — ask me anything',
  'status.thinking': 'analyzing "{query}"',
  'status.fetching': 'fetching data from services',
  'status.streaming': 'generating response',
  'status.discovering': 'discovering UADP services...',
  'status.discovering_domains': 'probing {domains} for UADP...',

  // ── Astral's own UADP service (astral.perseusoft.tech) ────────────────
  // Chrome only. The page copy itself arrives from the service in English
  // and is rendered verbatim — we translate the frame, not the content.
  'astral.section.overview': 'Overview',
  'astral.section.how_it_works': 'How it works',
  'astral.section.features': 'What it does',
  'astral.section.protocol': 'The protocol',
  'astral.section.downloads': 'Downloads',

  'astral.hero.status_tip': 'Release stage',
  'astral.hero.facts': 'Key facts',
  'astral.hero.open_site': 'Open {host} in your browser',
  'astral.hero.playground': 'Playground',
  'astral.hero.open_playground': 'Try Astral in your browser',

  'astral.flow.step': 'Step {n}: {stage}',
  'astral.flow.step_of': 'Step {n} of {total}: {stage}',
  'astral.flow.subsystem': 'The part of Astral that does this',

  'astral.feature.open_link': 'Learn more',
  'astral.feature.open_link_tip': 'Open the page for {title}',

  'astral.download.get': 'Download',
  'astral.download.get_tip': 'Download Astral for {name}',
  'astral.download.resolving': 'Checking the latest version…',
  'astral.download.version_tip': 'Version read from the live release manifest',
  'astral.download.unavailable_tip': 'The latest release has no file for this platform',
  'astral.download.your_system': 'Your system',
  'astral.download.your_system_tip': 'This matches the system you are running',
  'astral.download.retry': 'Try again',
  'astral.download.copy_command': 'Copy command',
  'astral.download.copied': 'Copied',
  'astral.download.hint_show': 'Show what to do after installing',
  'astral.download.hint_hide': 'Hide what to do after installing',
  'astral.download.unsigned_notice': 'These are unsigned pre-alpha builds, so your system will warn you the first time you open one. Each card says exactly how to get past it.',
  'astral.download.error.network': 'Could not reach the release manifest, so there is no version to show.',
  'astral.download.error.http': 'The release manifest refused the request, so there is no version to show.',
  'astral.download.error.timeout': 'The release manifest took too long to answer, so there is no version to show.',
  'astral.download.error.malformed': 'The release manifest could not be read, so there is no version to show.',
  'astral.download.error.missing_resolve': 'This download does not say where its release manifest is, so there is no version to show.',
  'astral.download.warning.gatekeeper': 'macOS will block it on first open — run:',
  'astral.download.warning.smartscreen': 'Windows SmartScreen will warn you:',
  'astral.download.warning.none': 'To run it:',

  // Render layer — service attribution and visual identity.
  // The header these strings live in is a security control, not a credit line:
  // a service may only paint its own panel background once the reader can see
  // whose panel it is. Keep them short enough to survive a 320px panel.
  'render.attribution.from': 'Data from',
  'render.attribution.tooltip': '{name} published this data at {domain}. Astral renders it — the content is not Astral’s.',
  'render.attribution.unknown': 'Unidentified source',
  'render.attribution.unknown_tooltip': 'This service does not publish a name and domain, so Astral renders it in Astral’s own appearance and will not let it paint its own background.',
  'render.attribution.themed': 'Styled by {name}',
  'render.attribution.themed_tooltip': '{name} declared this panel’s colours, type and motion in its UADP manifest. Astral enforces readable contrast, caps motion and uses only fonts bundled with the app.',
  'render.unknown.show_json': 'Show JSON',
  'render.unknown.hide_json': 'Hide JSON',
  'render.unknown.json_tip': 'Astral has no component for this UADP type yet, so it shows the raw object',
  // ── Content language (§19) ────────────────────────────────────────────
  // What a service answered in, and who translated it. Every one of these is a
  // statement about someone else's content, so none of them may overstate:
  // "in English" is a fact, "translated from English" is a fact, and when the
  // service said nothing the string says exactly that.
  'language.content_in': 'In {language}',
  'language.unstated': 'Language not stated',
  'language.unstated_tip':
    'This service did not say what language it answered in, so Astral is not claiming one.',
  'language.service_lacks_tip':
    'This service does not offer content in {your_language}, so it answered in {service_language}.',
  'language.fallback_tip':
    'This service answered in {service_language} rather than {your_language} for this request.',
  // §19.5: the response matched the request and this one item did not. Not the
  // same sentence as `fallback_tip` — there the whole answer came back in
  // another language; here the service answered in the reader's own and simply
  // has not translated this part yet, which is a different fact about a
  // different thing and must not be worded as though the service got it wrong.
  'language.object_foreign_tip':
    'This service answered in {your_language}, but it has not translated this item yet, so it is in {service_language}.',
  'language.translated_from': 'Translated from {language}',
  'language.translated_by_astral_tip':
    'Machine-translated from {language} by Astral using {engine}. The service’s own wording is one click away.',
  'language.translated_by_service_tip': 'The service provided this translation from {language}.',
  'language.engine_unknown': 'an unnamed model',
  'language.show_original': 'Show original',
  'language.show_original_tip': 'Show the service’s own wording, untranslated',
  'language.show_translation': 'Show translation',
  'language.show_translation_tip': 'Go back to the machine translation',
  'language.showing_original': 'Original wording',
  'language.translate': 'Translate',
  'language.translate_tip': 'Machine-translate this content into {language}. It is sent to a language model.',
  'language.translating': 'Translating…',

  // Which language to put it into. `service` first and never as a machine
  // translation: a language the publisher already has is the author's own
  // words, costs no model call and carries no translation stamp.
  'language.target': 'Choose a language',
  'language.target_tip': 'Choose which language to read this in',
  'language.target_service': 'from the publisher',
  'language.target_machine': 'translated',
  'language.target_service_tip':
    'Ask {service} for this in {language} — their own words, not a translation. Nothing is sent to a model.',
  'language.target_machine_tip':
    'Have Astral machine-translate this into {language}. It is sent to a language model and labelled as a translation.',
  'language.skipped_never': 'Translation is off in Settings, so this is shown as the service sent it.',
  'language.skipped_ask': 'Astral asks before translating. Nothing has been sent to a model.',
  'language.skipped_elevated':
    'This service handles sensitive data, so it is never translated without your explicit permission.',
  'language.skipped_unknown_source':
    'Astral cannot tell which language this is, and will not guess in order to translate it.',
  'language.failed_error': 'The translation failed, so the original content is shown.',
  'language.failed_timeout': 'The translation took too long, so the original content is shown.',
  'language.failed_quota': 'The free translation allowance is spent, so the original content is shown.',
  'language.failed_no_provider': 'No translation model is available, so the original content is shown.',
  'settings.translate_content': 'Translate content',
  'settings.translate_content.hint':
    'What Astral does when a service has no content in your language. It always says when something was machine-translated.',
  'settings.translate_content.never': 'Never',
  'settings.translate_content.never_tip': 'Show content in the language the service sent, marked as such',
  'settings.translate_content.ask': 'Ask',
  'settings.translate_content.ask_tip': 'Offer a translation once per service, and translate only when you say so',
  'settings.translate_content.always': 'Always',
  'settings.translate_content.always_tip':
    'Translate automatically. Sensitive services still ask first, and every translation is labelled.',

  // ── Render preferences (§17) ──────────────────────────────────────────
  // How much of a service's declared identity the user lets through, and
  // whether anything is allowed to move. The first is taste; the second is not,
  // which is why the motion row says out loud that the system setting wins.
  'settings.link_open': 'When you click a link',
  'settings.link_open.hint':
    'Astral is the browser, so links stay inside it. Read turns the page into a UADP panel; Browser mode loads the real page in an Astral browser panel.',
  'settings.link_open.ask': 'Ask',
  'settings.link_open.ask_tip': 'Offer both, every time',
  'settings.link_open.read': 'Read it',
  'settings.link_open.read_tip': 'Always extract the page into a UADP panel',
  'settings.link_open.browse': 'Browser mode',
  'settings.link_open.browse_tip': 'Always load the real page in an Astral browser panel',
  'settings.link_open.note':
    '{key}-click a link to use your system browser just that once. Shift-click to be asked again.',
  'settings.service_theme': 'Service appearance',
  'settings.service_theme.hint':
    'How much of a service’s own look Astral shows. Readable contrast, capped motion and Astral’s own fonts are enforced at every level, and the panel always says whose data it is.',
  'settings.service_theme.full': 'Full',
  'settings.service_theme.full_tip': 'Colours, type, shape and motion, as the service declared them',
  'settings.service_theme.palette_only': 'Colours',
  'settings.service_theme.palette_only_tip': 'The service’s colours, with Astral’s own type, shape and motion',
  'settings.service_theme.off': 'Off',
  'settings.service_theme.off_tip': 'Astral’s appearance everywhere, whatever a service declares',
  'settings.reduce_motion': 'Reduce motion',
  'settings.reduce_motion.hint':
    'Stops panels, cards and service animations from moving. Adds to your system setting — it can never turn motion back on for someone whose system asked for stillness.',
  'settings.reduce_motion.on_hint': 'Stop animating panels and content',
  'settings.reduce_motion.off_hint': 'Allow Astral’s animations again',
  'settings.reduce_motion.os_note': 'Your system asks for reduced motion, so motion stays off either way.',

  // ── Mini TV ───────────────────────────────────────────────────────────
  'minitv.title': 'Mini TV',
  'minitv.watch': 'Watch in Mini TV',
  'minitv.watch_desc':
    'A floating window that keeps playing while you open panels, ask questions and move around Astral.',
  'minitv.close': 'Close the Mini TV',
  'minitv.size_cycle': 'Change the size',
  'minitv.fullscreen': 'Fullscreen',
  'minitv.exit_fullscreen': 'Leave fullscreen (Esc)',
  'minitv.popout': 'Float it over everything',
  'minitv.resize': 'Drag to resize',
  'minitv.corner.top-left': 'Move to the top left',
  'minitv.corner.top-right': 'Move to the top right',
  'minitv.corner.bottom-left': 'Move to the bottom left',
  'minitv.corner.bottom-right': 'Move to the bottom right',
  'minitv.native_pip': 'Playing in Picture in Picture',
  'minitv.pip_window': 'Playing in the floating window',
  'minitv.bring_back': 'Bring it back here',
  'minitv.retry': 'Try again',
  'minitv.loading': 'Starting the player…',
  'minitv.player_missing': 'The Mini TV player is not part of this build yet.',
  'minitv.open_original': 'Open it where it lives',
  'minitv.too_small': 'Not enough room on the canvas for the Mini TV.',
  // ── Export ────────────────────────────────────────────────────────────
  'export.generated': 'Generated by Astral · {date}',

  // ââ Mini TV player ââââââââââââââââââââââââââââââââââââââââââââââââââââ
  'video.play': 'Play',
  'video.pause': 'Pause',
  'video.mute': 'Mute',
  'video.unmute': 'Unmute',
  'video.volume': 'Volume',
  'video.seek': 'Seek',
  'video.speed': 'Speed',
  'video.quality': 'Quality',
  'video.quality.auto': 'Auto',
  'video.subtitles': 'Subtitles',
  'video.subtitles.off': 'Off',
  'video.subtitles.forced': 'forced',
  'video.settings': 'Player settings',
  'video.fullscreen': 'Fullscreen',
  'video.fullscreen_exit': 'Exit fullscreen',
  'video.pip': 'Picture in picture',
  'video.pip.exit': 'Leave picture in picture',
  'video.pop_out': 'Pop out into its own window',
  'video.live': 'Live',
  'video.loading': 'Loading…',
  'video.buffering': 'Buffering…',
  'video.retry': 'Try again',
  'video.details': 'Technical details',
  'video.details_hide': 'Hide details',
  'video.embed_title': 'Video',
  'video.error.no_mse': 'This window cannot play streaming video: it has no Media Source Extensions and does not support HLS natively.',
  'video.error.network': 'The stream could not be reached. Check the connection and try again.',
  'video.error.manifest': 'The stream’s playlist could not be read — it is not a format this player understands.',
  'video.error.media': 'The video arrived but could not be decoded. Its codec is probably not one this system has.',
  'video.error.decode': 'Decoding failed partway through. The file may be damaged.',
  'video.error.drm': 'This video is encrypted with a system Astral cannot decrypt. Widevine ships inside Chrome, not in the operating system’s web engine, so this service cannot play here.',
  'video.error.embed_origin': 'The local player origin could not be started, so the provider’s video cannot be framed.',
  'video.error.provider_table': 'Astral could not read its list of video providers, so it does not know how to frame this one.',
  'video.error.bad_video_id': 'That video id is not one this player will open.',
  'video.error.autoplay_blocked': 'Press play to start — this window does not allow video to begin on its own.',
  'video.error.unknown': 'Playback stopped and the player was not told why.',
  'video.pip.unsupported': 'This window has no picture-in-picture.',
  'video.pip.rejected': 'Picture-in-picture was refused. It has to be started by a click.',
  'video.pip.unconfirmed': 'The system accepted picture-in-picture and never opened the window. Playing inline instead.',
  'video.drm.usable': 'Usable — confirmed by creating decryption keys',
  'video.drm.announced_only': 'Announced but unusable — the system claims support and fails when asked to decrypt',
  'video.drm.unsupported': 'Not supported in this window',

  // ── Conectores ───────────────────────────────────────────────────────────
  // One list of every way Astral can connect to something. The copy carries
  // the honesty: each row states what it is and what it still needs, and no
  // string here claims an integration that does not exist.
  'topbar.connectors.label': 'Streaming',
  'topbar.connectors.tip': 'Streaming services, and everything else you can watch (⌘J)',
  'connectors.title': 'Streaming',
  'connectors.subtitle': 'What you can watch, and how each one actually plays.',
  'connectors.close': 'Close',
  'connectors.search_placeholder': 'Search…',
  'connectors.retry': 'Try again',
  'connectors.no_action': 'nothing to press',
  // Shown only when the manifest named a publisher: one of the fifteen UADP
  // services does. Name and domain appear together because the name on its
  // own is not something a reader can check.
  'connectors.published_by': 'published by {publisher} · {domain}',

  'connectors.state.ready': 'ready',
  'connectors.state.needs_session': 'needs a session',
  'connectors.state.needs_link': 'needs a link',
  'connectors.state.demo': 'demo data',
  'connectors.state.unknown': 'not checked',
  'connectors.state.unreachable': 'unreachable',

  'connectors.badge.cosmos': 'reference',
  'connectors.badge.external': 'external',
  'connectors.badge.searchable': 'searchable',
  'connectors.badge.demo': 'demo only',
  'connectors.badge.live': 'live',
  'connectors.badge.audio_only': 'audio only',
  'connectors.badge.no_time_api': 'pop-out restarts',
  'connectors.badge.borrowed_id': 'may break',

  'connectors.streaming.title': 'Streaming',
  'connectors.streaming.body': 'The big services, and how each one reaches you. Each one opens inside Astral — a surface in the canvas with no URL bar and no browser furniture, filling the content area, on the account you are already signed in with on this machine. The same service in a window of its own is one press away, and so is the full site in a browser panel, which is the route to the support, subscription and sign-in pages a streaming surface hands to your browser. Either way you sign in with your own account and DRM is served exactly as the service serves it — real ways in, and not the same thing as a Mini TV. The two Astral can frame itself say so on their own row. Nothing here has been tested playing behind a login, and the surface inside Astral has not been watched opening even once.',
  'connectors.streaming.subtitle': '{domain}',
  'connectors.streaming.action_mounted': 'Open inside Astral',
  'connectors.streaming.action_app': 'Open in its own window',
  'connectors.streaming.action_minitv': 'Paste a link',
  'connectors.streaming.open_site_browser': 'Or open the full site in a browser panel',
  'connectors.streaming.app_failed': 'Astral could not open {service} as an app: {error}',
  'connectors.streaming.play.minitv_keeps_time': 'Plays in the Mini TV — a floating window Astral frames itself, and it keeps your place when you pop it out.',
  'connectors.streaming.play.minitv_restarts': 'Plays in the Mini TV — a floating window Astral frames itself. It has no time API, so popping it out restarts from the beginning.',
  'connectors.streaming.play.registry_unread': 'Astral has not read its video registry yet, so it cannot say whether this one plays in the Mini TV.',
  'connectors.streaming.registry_missing': 'Astral expected to frame {service} in the Mini TV through `{slug}`, and its video registry does not carry that. The Mini TV is not offered rather than offered and broken; opening it inside Astral is unaffected.',

  // The mounted streaming surface itself — `components/streaming/StreamingPanelBody.tsx`.
  // `fill`/`shrink` are the one gesture that surface has, and they are labelled
  // in words rather than left as an icon: a service that can only sit in a small
  // panel is the thing the user called "not an app".
  'streaming.surface.inside': 'inside Astral',
  'streaming.surface.fill': 'Fill Astral',
  'streaming.surface.fill_tip': 'Give this service the whole content area',
  'streaming.surface.shrink': 'Shrink to panel',
  'streaming.surface.shrink_tip': 'Put it back in a panel you can move and resize',
  'streaming.surface.paused': 'Paused — bring this to the front to resume',
  'streaming.surface.failed': 'Astral could not open {service} inside itself.',
  // Icon-only and borrowed verbatim from the browser panel's own control, because
  // a mounted service that paints HTML and no video says nothing on the Rust side:
  // the webview's console is the only place a DRM licence or a media error speaks.
  'streaming.surface.devtools': 'DevTools',
  'streaming.surface.devtools_tip':
    'Open the developer tools for this surface — the webview’s own console, where a playback or DRM failure says what went wrong',
  'streaming.surface.devtools_waiting': 'DevTools — available once the service has mounted',

  'connectors.session.signed_in': 'Signed in',
  'connectors.session.signed_in.detail': 'Astral can see this service’s own sign-in cookie — its name only, never its value. That is the one thing here that proves a session.',
  'connectors.session.seen_cannot_tell': 'Can’t tell — its sign-in cookie was not there',
  'connectors.session.seen_cannot_tell.detail': 'Astral knows this service’s sign-in cookie name and did not find it. That is not proof you are signed out: services rename their cookies, and a stale name has to degrade into not knowing rather than into a wrong answer.',
  'connectors.session.cannot_check': 'No way to tell — Astral knows no sign-in cookie for this one',
  'connectors.session.cannot_check.detail': 'Astral can see that this site stored data on your device, and opening it once without signing in does that too. It knows no sign-in cookie name for this service, so it can never answer either way here. Only one service has a cookie name behind it, because a guessed name would report you signed in when you are not.',
  'connectors.session.signed_out': 'Not signed in — nothing stored for this site',
  'connectors.session.signed_out.detail': 'This site has stored nothing on your device, so there is nowhere for a session to be. It also means you have not opened it in Astral: merely visiting a site leaves data behind.',
  'connectors.session.no_information': 'Astral can’t report sign-in state here',
  'connectors.session.no_information.detail': 'Either this platform has no data store Astral knows how to read, or the store did not answer. Nothing was checked, which is not the same as nothing being found.',
  'connectors.session.not_probed': 'The probe answered without this site',
  'connectors.session.not_probed.detail': 'Astral asked `browser_session_probe` about this domain and it came back unmentioned. That is a defect in the probe, not a fact about your account — and it is deliberately not rendered as “never opened”.',
  'connectors.session.unavailable_note': 'This build cannot read sign-in state: `browser_session_probe` is not available or did not answer, so every row below says so rather than guessing. No cookie value is ever read either way.',

  'connectors.uadp.title': 'UADP services',
  'connectors.uadp.moved': 'The UADP services moved to Settings → Services. They are the protocol’s own reference deployments — useful for checking what discovery reached and which services need a sign-in — but they are not something you watch, which is why they are no longer at the top of this menu.',
  'connectors.uadp.moved_action': 'Open Settings → Services',
  'connectors.uadp.body': 'The real protocol: the service answers with structured data and Astral renders it. Opening one asks the agent for it, which is the only way a UADP service is ever fetched.',
  'connectors.uadp.subtitle': '{host} · {count} endpoints',
  'connectors.uadp.subtitle_category': '{category} · {host} · {count} endpoints',
  'connectors.uadp.action': 'Open',
  'connectors.uadp.intent': 'Show me what {service} has',
  'connectors.uadp.open_site': 'Open the publisher’s site in Astral',
  'connectors.uadp.empty': 'Astral reached the network and nothing is registered. There is no UADP service to show yet.',
  'connectors.uadp.unreachable': 'Astral could not reach a single UADP service. This is not an empty list — discovery found nothing to talk to, so something between you and them is down.',
  'connectors.uadp.reach_unknown': 'There are no services, and `{command}` does not say whether Astral reached any. So this could be an empty catalog or a failed round — Astral will not guess which.',
  'connectors.uadp.legacy_notice': 'Read from the older `uadp_list_services`, which does not report sign-in state or whether discovery reached anything. Every row below is therefore marked "not checked" rather than ready.',
  'connectors.uadp.auth.unnamed': 'This service needs you signed in and does not say how. Astral has no sign-in flow wired to the frontend yet — this is a wiring defect, not a setting you are missing.',
  'connectors.uadp.auth.passkey': 'This service asks for a passkey. Astral has no passkey flow on this screen — `identity-broker` is not reachable from the frontend yet. This is a wiring defect.',
  'connectors.uadp.auth.oauth': 'This service asks for OAuth. Astral has no OAuth flow wired yet, so there is nothing here to press. This is a wiring defect.',
  'connectors.uadp.auth.api_key': 'This service asks for an API key. Astral can store one in your keychain but has no screen that asks for it yet. This is a wiring defect.',
  'connectors.uadp.auth.declared_none': 'This service declares that it authenticates nobody (‘none’) and at the same time gates one of its endpoints behind a sign-in. The manifest contradicts itself, so Astral has nowhere to send you and will not invent a destination.',
  'connectors.uadp.auth.unknown_kind': 'This service asks for sign-in of a kind Astral does not recognise: "{kind}". Nothing is wired for it, so there is nothing to press.',

  'connectors.minitv.title': 'More sources',
  'connectors.minitv.body': 'The rest of what the Mini TV can frame. Real connectors, just not what anyone means by a streaming service. A provider on its own cannot play anything — it needs a link, and Astral recognises only the link shapes its video registry owns.',
  'connectors.minitv.subtitle': 'embed · {slug}',
  'connectors.minitv.action': 'Paste a link',
  'connectors.minitv.play': 'Play',
  'connectors.minitv.link_placeholder': 'Paste a {provider} link…',
  'connectors.minitv.link_hint': 'The link decides the provider — Astral reads the id out of the URL rather than guessing.',
  'connectors.minitv.unrecognised': 'That is not a link Astral recognises as a single {provider} video. A channel or a search page has no one video to play.',

  'connectors.browser.title': 'Your sites',
  'connectors.browser.body': 'Everything else — most of the web. Astral opens the site in its own browser inside the app, you sign in there, and prism can then read the page as UADP. Sites appear here once you have opened them, so there is no list of brands Astral has not integrated.',
  'connectors.browser.subtitle_once': 'opened once',
  'connectors.browser.subtitle_many': 'opened {visits} times',
  'connectors.browser.action': 'Open',
  'connectors.browser.placeholder': 'Open a site — crunchyroll.com',
  'connectors.browser.open': 'Open',
  'connectors.browser.empty': 'No sites yet. Open one above and it stays here.',
  'connectors.browser.forget': 'Forget this site',
} as Record<string, string>;
