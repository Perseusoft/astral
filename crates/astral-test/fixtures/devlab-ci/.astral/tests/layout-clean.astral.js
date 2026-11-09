/* astral-test {"version":1,"id":"layout-clean","name":"Clean responsive page has no layout errors","ticket":"Perseusoft/astral#39","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false,"readOnly":true,"viewports":["mobile","desktop"]} */
// Its header lists viewports; the `layout` collection runs it at mobile, tablet and desktop instead.
return await astral.test('Clean responsive page has no layout errors', async () => {
  await astral.step('Open the clean page', () => astral.navigate({url: astral.url('/layout/clean.html')}));
  await astral.step('Check the layout', async () => {
    await astral.expect.visible({role: 'heading', name: 'Welcome to the spring sale'});
    await astral.expect.layout();
  });
});
