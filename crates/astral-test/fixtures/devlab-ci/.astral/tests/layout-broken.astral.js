/* astral-test {"version":1,"id":"layout-broken","name":"Broken page fails the layout check (known faults)","ticket":"Perseusoft/astral#39","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false,"readOnly":true} */
// Fails on purpose: .astral/config.json turns on layoutCheck for it (tests.layout-broken), and the
// page has an overflowing headline, an overlapping badge, a 16 px button and 10 px text.
return await astral.test('Broken page fails the layout check', async () => {
  await astral.step('Open the broken page', () => astral.navigate({url: astral.url('/layout/broken.html')}));
  await astral.step('The page loads', () => astral.expect.visible({role: 'button', name: 'Pay now'}));
});
