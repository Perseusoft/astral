/* astral-test {"version":1,"id":"wrong-greeting","name":"Greeting shows the user (wrong expectation)","ticket":"Perseusoft/astral#37","env":"local","record":"steps","author":"agent","createdAt":1794200000000,"updatedAt":1794200000000,"temporary":false,"credentials":["devlab.demo"]} */
return await astral.test('Greeting shows the user', async () => {
  await astral.step('Sign in', async () => {
    await astral.navigate({url: astral.url('/login')});
    await astral.fill({locator: {role: 'textbox', name: 'Email', exact: true}, credential: 'devlab.demo', field: 'username'});
    await astral.fill({locator: {role: 'textbox', name: 'Password', exact: true}, credential: 'devlab.demo', field: 'password'});
    await astral.click({locator: {role: 'button', name: 'Sign in'}});
    await astral.expect.url('/account');
  });
  await astral.step('Greeting', async () => {
    await astral.expect.text({role: 'heading', nth: 0}, 'Hi, Nobody');
  });
});
