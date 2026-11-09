/* astral-test {"version":1,"id":"forgot-password","name":"Forgot password sends a link","ticket":"Perseusoft/astral#37","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false} */
return await astral.test('Forgot password sends a link', async () => {
  await astral.step('Open the forgot password page', () => astral.navigate({url: astral.url('/forgot-password')}));
  await astral.step('Ask for a link', async () => {
    await astral.type({locator: {role: 'textbox', name: 'Email'}, text: 'demo@devlab.test'});
    await astral.click({locator: {role: 'button', name: 'Send link'}});
    await astral.expect.text('If that email is registered');
  });
});
