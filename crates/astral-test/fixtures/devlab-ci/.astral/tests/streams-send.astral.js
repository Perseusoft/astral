/* astral-test {"version":1,"id":"streams-send","name":"The agent sends on the page's WebSocket","ticket":"Perseusoft/astral#161","env":"local","record":"steps","author":"agent","createdAt":1796000000000,"updatedAt":1796000000000,"temporary":false,"readOnly":false} */
// Needs the stream send group: `astral-test run --allow-stream-send`.
return await astral.test("The agent sends on the page's WebSocket", async () => {
  await astral.step('Open the streams page', () => astral.navigate({url: astral.url('/streams.html')}));
  let ws;
  await astral.step('Wait for the socket to greet the page', async () => {
    ws = (await astral.streams.list()).streams.find((s) => s.kind === 'websocket');
    if (!ws) throw new Error('no WebSocket was recorded');
    await astral.expect.stream({jsonPath: '$.event', equals: 'welcome'}, {streamId: ws.id});
  });
  await astral.step('Send a ping and read the echo', async () => {
    await astral.streams.send({streamId: ws.id, data: '{"cmd":"ping"}'});
    await astral.expect.stream({jsonPath: '$.echo.cmd', equals: 'ping'}, {streamId: ws.id});
  });
  await astral.step('Ask for a burst of three messages', async () => {
    await astral.streams.send({streamId: ws.id, data: '{"cmd":"burst","n":3}'});
    await astral.expect.stream({jsonPath: '$.i', equals: 3}, {streamId: ws.id});
  });
});
