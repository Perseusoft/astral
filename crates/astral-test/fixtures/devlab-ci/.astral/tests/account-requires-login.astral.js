/* astral-test {"version":1,"id":"account-requires-login","name":"Account page requires a session","ticket":"Perseusoft/astral#37","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false,"readOnly":true} */
return await astral.test('Account page requires a session', async () => {
  await astral.step('Open the account page signed out', () => astral.navigate({url: astral.url('/account')}));
  await astral.step('It redirects to sign in', async () => {
    await astral.expect.url('/login');
    await astral.expect.visible({role: 'button', name: 'Sign in'});
  });
});
