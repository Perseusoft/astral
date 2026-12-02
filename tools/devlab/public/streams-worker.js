// A dedicated Worker that owns a WebSocket (DevLab's /ws).
const ws = new WebSocket((self.location.protocol === 'https:' ? 'wss://' : 'ws://') + self.location.host + '/ws');
ws.onopen = () => postMessage({ state: 'open' });
ws.onmessage = (e) => postMessage({ state: 'open', text: String(e.data) });
ws.onclose = () => postMessage({ state: 'closed' });
