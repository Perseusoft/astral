/* @refresh reload */
import { render } from 'solid-js/web';
import App from './App';
import './index.css';
import './store/theme'; // Initialize theme on startup

const root = document.getElementById('root');

render(() => <App />, root!);
