/* @refresh reload */
/**
 * The Picture-in-Picture window's entry point.
 *
 * A separate Vite entry (`pip.html`) rather than a route of the main app, so
 * this window does not boot the chat shell, the canvas, the agent runtime, the
 * UADP registry, the i18n dictionary or the theme store in order to show a
 * 320-pixel video. It loads a stylesheet, a player and the playback gate.
 */
import { render } from 'solid-js/web';
import PipApp from './PipApp';
import './pip.css';

// ── Where the Mini TV player is registered ───────────────────────────────────
//
// `apps/desktop/src/components/video/` is owned by another workstream and is
// not present on this branch's merge base, so the import cannot be static
// without breaking `tsc`. When that directory lands, this is the whole
// integration:
//
//   import { MiniTvPlayer } from '../components/video';
//   import { registerMiniTvPlayer } from './mini-tv-slot';
//   registerMiniTvPlayer((props) => <MiniTvPlayer ... />);
//
// Until then the window renders a visible "no player registered" notice rather
// than a black rectangle — see `mini-tv-slot.tsx` for why it is loud.

const root = document.getElementById('pip-root');
if (root === null) {
  throw new Error('pip.html is missing its #pip-root element');
}
render(() => <PipApp />, root);
