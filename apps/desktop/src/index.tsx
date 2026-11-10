/* @refresh reload */
import { render } from 'solid-js/web';
import { setRendererTranslator, setReleaseManifestFetcher } from '@astral/uadp-renderer';
import App from './App';
import { RootErrorBoundary } from './components/shell/RootErrorBoundary';
import { t } from './i18n';
import { isTauri } from './lib/platform';
import { installContextMenuGuard } from './lib/context-menu';
import './index.css';
import './store/theme'; // Initialize theme on startup
// Injects the reduced-motion / chrome-token stylesheet and starts tracking
// `prefers-reduced-motion`, so the preference holds from the first frame.
import './store/render-prefs';

// The renderer package is built standalone and cannot import this app's
// dictionary, so it is handed the translator once, here. `t` reads the language
// store, so strings inside UADP components follow a language change like every
// other string in the app.
setRendererTranslator(t);

// `uadp:download` objects resolve their version from a release manifest on
// downloads.perseusoft.tech, which allowlists exactly one CORS origin — the
// landing site. A webview fetch from tauri://localhost gets no
// Access-Control-Allow-Origin and is blocked, so inside Tauri the read goes
// through Rust, which has no such rule. Outside Tauri (playground, dev server)
// nothing is registered and the renderer uses plain fetch.
if (isTauri()) {
  setReleaseManifestFetcher(async (url: string) => {
    const { fetchUrlInUserLanguage } = await import('./lib/content-language');
    return JSON.parse(await fetchUrlInUserLanguage(url)) as unknown;
  });
}

// Hide the webview's native "Reload / Inspect Element" menu on Astral's own
// UI (#29). Browser panels are separate child webviews and are unaffected.
installContextMenuGuard();

const root = document.getElementById('root');

// A promise nobody caught is otherwise invisible in a packaged build. Log it;
// do not swallow it (no preventDefault), and do not tear the UI down for it.
window.addEventListener('unhandledrejection', (event) => {
  console.error('[root] unhandled promise rejection:', event.reason);
});

render(
  () => (
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  ),
  root!,
);
