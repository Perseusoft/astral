/* astral-test {"version":1,"id":"checkout-no-errors","name":"Checkout raises no errors (known bug)","ticket":"Perseusoft/astral#37","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false} */
return await astral.test('Checkout raises no errors', async () => {
  await astral.step('Open the store', () => astral.navigate({url: astral.url('/')}));
  await astral.step('Pay', async () => {
    await astral.click({locator: {role: 'button', name: 'Pay'}});
    await astral.expect.noErrors({waitMs: 1500});
  });
});
