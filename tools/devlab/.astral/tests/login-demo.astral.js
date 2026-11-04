/* astral-test {"version":1,"id":"login-demo","name":"Login demo con credencial guardada","ticket":"Perseusoft/astral#31","env":"local","credentials":["devlab.demo"],"record":"actions","author":"agent","createdAt":1793800000000,"updatedAt":1793800000000,"temporary":false} */
// tabId is not needed: test_run / the Tests panel open the tab and pass it to the script.
return await astral.test('Login demo con credencial guardada', async () => {
  await astral.step('Abrir el login', () => astral.navigate({url: astral.url('/login')}));
  await astral.step('Iniciar sesión', async () => {
    await astral.fill({locator: {role: 'textbox', name: 'Correo electrónico', exact: true}, credential: 'devlab.demo', field: 'username'});
    await astral.fill({locator: {role: 'textbox', name: 'Contraseña', exact: true}, credential: 'devlab.demo', field: 'password'});
    await astral.click({locator: {role: 'button', name: 'Iniciar sesión'}});
    await astral.expect.url('/account');
    await astral.expect.text('Hola, Usuaria Demo');
    await astral.expect.noErrors();
  });
  await astral.step('Cerrar sesión', async () => {
    await astral.click({locator: {role: 'button', name: 'Cerrar sesión'}});
    await astral.expect.url('/login');
  });
}, {record: 'actions'});
