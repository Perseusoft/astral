/* @refresh reload */
import { render } from 'solid-js/web';
import { setRendererTranslator, setReleaseManifestFetcher } from '@astral/uadp-renderer';
import App from './App';
import { t } from './i18n';
import { isTauri } from './lib/platform';
import './index.css';
import './store/theme'; // Initialize theme on startup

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
    const { invoke } = await import('@tauri-apps/api/core');
    return JSON.parse(await invoke<string>('fetch_url', { url })) as unknown;
  });
}

const root = document.getElementById('root');

render(() => <App />, root!);
