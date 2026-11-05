/* astral-test {"version":1,"id":"login-demo","name":"Login demo with a saved credential","ticket":"Perseusoft/astral#31","env":"local","credentials":["devlab.demo"],"record":"actions","author":"agent","createdAt":1793800000000,"updatedAt":1793800000000,"temporary":false} */
// tabId is not needed: test_run / the Tests panel open the tab and pass it to the script.
return await astral.test('Login demo with a saved credential', async () => {
  await astral.step('Open the login page', () => astral.navigate({url: astral.url('/login')}));
  await astral.step('Sign in', async () => {
    await astral.fill({locator: {role: 'textbox', name: 'Email', exact: true}, credential: 'devlab.demo', field: 'username'});
    await astral.fill({locator: {role: 'textbox', name: 'Password', exact: true}, credential: 'devlab.demo', field: 'password'});
    await astral.click({locator: {role: 'button', name: 'Sign in'}});
    await astral.expect.url('/account');
    await astral.expect.text('Hi, Demo User');
    await astral.expect.noErrors();
  });
  await astral.step('Sign out', async () => {
    await astral.click({locator: {role: 'button', name: 'Sign out'}});
    await astral.expect.url('/login');
  });
}, {record: 'actions'});
