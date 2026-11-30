/* @refresh reload */
/**
 * Entry of the tab windows' chrome bar (#165): `tabwin.html`, the document of
 * the native windows a panel is detached to and of an MCP agent's own windows.
 * A separate Vite entry, like the PiP window's, so it does not boot the chat
 * shell. The page itself is a child webview Rust places below this bar.
 */
import { render } from 'solid-js/web';
import TabwinApp from './TabwinApp';
import { installContextMenuGuard } from '../lib/context-menu';
import '../store/theme';
import '../index.css';

installContextMenuGuard();

const root = document.getElementById('tabwin-root');
if (root === null) {
  throw new Error('tabwin.html is missing its #tabwin-root element');
}
render(() => <TabwinApp />, root);
