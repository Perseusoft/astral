/* astral-test {"version":1,"id":"streams-worker","name":"A WebSocket opened by a Worker is seen through the DevTools protocol","ticket":"Perseusoft/astral#161","env":"local","record":"steps","author":"agent","createdAt":1796000000000,"updatedAt":1796000000000,"temporary":false,"readOnly":true} */
// Only the Chrome engine can pass this: a page hook never sees a socket inside a Worker (WebKit),
// the DevTools protocol does (source "cdp"). Not part of the app's own checks.
return await astral.test('A WebSocket opened by a Worker is seen through the DevTools protocol', async () => {
  await astral.step('Open the page whose Worker owns the socket', () => astral.navigate({url: astral.url('/streams-worker.html')}));
  await astral.step('The Worker\'s socket is listed and readable', async () => {
    await astral.expect.text('open');
    const ws = (await astral.streams.list()).streams.find((s) => s.source === 'cdp');
    if (!ws) throw new Error('the Worker\'s WebSocket was not reported by the DevTools protocol');
    if (ws.canSend) throw new Error('a protocol-only socket must not be sendable');
    await astral.expect.stream({jsonPath: '$.event', equals: 'welcome'}, {streamId: ws.id});
  });
});
