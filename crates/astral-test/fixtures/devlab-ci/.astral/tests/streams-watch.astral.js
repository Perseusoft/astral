/* astral-test {"version":1,"id":"streams-watch","name":"Stream connections are recorded and readable","ticket":"Perseusoft/astral#161","env":"local","record":"steps","author":"agent","createdAt":1796000000000,"updatedAt":1796000000000,"temporary":false,"readOnly":true} */
// Reads a WebSocket, an EventSource and a streamed fetch; sends nothing.
return await astral.test('Stream connections are recorded and readable', async () => {
  await astral.step('Open the streams page', () => astral.navigate({url: astral.url('/streams.html')}));
  await astral.step('The WebSocket greets the page', async () => {
    const ws = (await astral.streams.list()).streams.find((s) => s.kind === 'websocket');
    if (!ws) throw new Error('no WebSocket was recorded');
    await astral.expect.stream({jsonPath: '$.event', equals: 'welcome'}, {streamId: ws.id});
  });
  await astral.step('The event stream says hello', async () => {
    await astral.expect.stream({text: 'sse-hello'}, {timeoutMs: 8000});
  });
  await astral.step('A streamed fetch delivers its last line', async () => {
    await astral.click({locator: {role: 'button', name: 'Start the stream'}});
    await astral.expect.stream({jsonPath: '$.done', equals: true}, {timeoutMs: 8000});
  });
});
