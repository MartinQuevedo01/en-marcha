// Usa el sistema de verdad como lo usarían dos personas: la jefa en su computadora y una electricista
// con el celular, que se queda sin señal en la mitad del trabajo.
//
//     APP_URL=http://localhost:8000 PASSWORD=… node checks/server.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const { APP_URL = 'http://localhost:8000', PASSWORD } = process.env;
const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const errors = [];

async function signIn(name, options) {
    const context = await browser.newContext({ locale: 'es-AR', ...options });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(`${name}: ${error.message}`));
    await page.goto(APP_URL);
    await page.getByLabel('Nombre').fill(name);
    await page.getByLabel('Contraseña').fill(PASSWORD);
    await page.getByRole('button', { name: 'Entrar' }).click();
    return page;
}

try {
    const board = await signIn('Laura Paz', { viewport: { width: 1280, height: 860 } });
    await board.getByRole('heading', { level: 1, name: /Compresión de gas: anda 1 de los 2/ }).waitFor();

    const phone = await signIn('Nadia Vega', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.getByRole('heading', { level: 1 }).waitFor();
    await phone.waitForFunction(async () => (await (await caches.open('en-marcha')).keys()).length > 3);

    // La orden aparece en el celular sin tocar nada
    await board.getByRole('button', { name: 'Dárselo hoy a Nadia Vega' }).click();
    const job = phone.locator('.job.repair');
    await job.waitFor();

    // Sin señal: la aplicación abre igual, con lo último que sabía
    await phone.context().setOffline(true);
    await phone.reload();
    await job.click();
    await phone.getByRole('button', { name: 'Empezar' }).click();
    await phone.getByText('Cortá la energía').click();
    await phone.getByText('Sin señal, por enviar: 2').waitFor();
    await phone.reload();  // y no se pierde nada si se cierra
    await phone.getByText('Sin señal, por enviar: 2').waitFor();
    while (await phone.locator('.checklist .next button').count()) await phone.locator('.checklist .next button').click();
    await phone.getByRole('button', { name: 'Terminar' }).click();
    await phone.getByText(/^Listo en/).waitFor();
    await phone.getByText(/^Sin señal, por enviar: \d/).waitFor();
    await board.getByRole('heading', { level: 1, name: /anda 1 de los 2/ }).waitFor();  // el tablero no se enteró

    // Vuelve la señal: se envía solo, y el tablero cambia sin recargar
    await phone.context().setOffline(false);
    await phone.getByText(/volvió a marcha/).waitFor();
    await board.getByRole('heading', { level: 1, name: /La planta tiene todo lo que necesita/ }).waitFor();

    // Al recargar sin señal, Chrome a veces deja salir un pedido y se pierde la respuesta. Igual quedó una sola vez
    await board.goto(`${APP_URL}/#/equipment/K-202`);
    await board.locator('.history tr.repair a').first().click();
    await board.locator('.events li', { hasText: 'Nadia Vega la terminó' }).waitFor();
    assert.equal(await board.locator('.events li', { hasText: 'Nadia Vega empezó' }).count(), 1);

    assert.deepEqual(errors, []);
    console.log('El sistema funciona.');
} finally {
    await browser.close();
}
