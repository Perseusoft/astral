/* astral-test {"version":1,"id":"store-scenarios","name":"Store scenarios","ticket":"Perseusoft/astral#37","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false} */
return await astral.test('Store scenarios', async () => {
  await astral.step('Open the store', () => astral.navigate({url: astral.url('/')}));
  await astral.step('Save an order', async () => {
    await astral.click({locator: {role: 'button', name: 'Save order'}});
    await astral.expect.request({urlContains: '/api/orders', method: 'POST', status: 201});
  });
  await astral.step('Go to settings without a reload', async () => {
    await astral.click({locator: {role: 'button', name: 'Go to settings (SPA)'}});
    await astral.expect.url('/settings');
  });
});
