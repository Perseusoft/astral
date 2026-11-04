/* @refresh reload */
/**
 * The Picture-in-Picture window's entry point.
 *
 * A separate Vite entry (`pip.html`) rather than a route of the main app, so
 * this window does not boot the chat shell, the canvas, the agent runtime, the
 * UADP registry or the theme store in order to show a 320-pixel video. The
 * measurement that justifies it: this entry builds to ~7 kB against the main
 * app's ~974 kB.
 */
import { render } from 'solid-js/web';
import PipApp from './PipApp';
import { installContextMenuGuard } from '../lib/context-menu';
import './pip.css';

// Same native-menu guard as the main window (#29).
installContextMenuGuard();

const root = document.getElementById('pip-root');
if (root === null) {
  throw new Error('pip.html is missing its #pip-root element');
}
render(() => <PipApp />, root);
