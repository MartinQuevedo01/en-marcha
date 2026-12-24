// Abre la demo ya armada en Chrome y la usa, antes de publicarla.
import assert from 'node:assert/strict';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

// Se sirve en una subcarpeta, como en GitHub Pages
const server = createServer((request, response) => {
    const path = normalize(new URL(request.url, 'http://x').pathname.replace(/^\/en-marcha\//, '')).replace(/^\.$/, 'index.html');
    if (path.startsWith('..') || !existsSync(join(dist, path))) return response.writeHead(404).end();
    response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
    return createReadStream(join(dist, path)).pipe(response);
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] });
const errors = [];

async function open(options, search = '') {
    const page = await browser.newPage(options);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => ['error', 'warning'].includes(message.type()) && errors.push(message.text()));
    await page.goto(`http://127.0.0.1:${server.address().port}/en-marcha/${search}`);
    await page.locator('.strips svg').first().waitFor({ timeout: 120_000 });
    return page;
}
const title = (page, name) => page.locator('.board').getByRole('heading', { level: 1, name }).waitFor({ timeout: 20_000 });
const goTo = (page, name) => page.getByRole('navigation').getByRole('link', { name }).click();
const pass = async (page, name) => {
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.pass button').disabled, null, { timeout: 60_000 });
};
async function drag(page, source, target) {
    await source.hover();
    await page.mouse.down();
    const { x, y } = await target.boundingBox();
    await page.mouse.move(x + 30, y + 30, { steps: 8 });
    await page.waitForTimeout(200);
    await page.mouse.up();
}
const fits = async page => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'La página se desborda a lo ancho');

try {
    const page = await open({ viewport: { width: 1440, height: 900 }, locale: 'es-AR' });
    const phone = page.locator('.phone');

    // Anoche se paró un compresor: se asigna, y quien lo repara se queda sin señal en el medio
    await title(page, /^Compresión de gas: anda 1 de los 2/);
    await page.getByRole('button', { name: 'Dárselo hoy a Nadia Vega' }).click();
    await phone.locator('.job.repair').click();
    await phone.getByRole('button', { name: 'Empezar' }).click();
    await page.locator('.stopped', { hasText: 'Nadia Vega trabaja en él' }).waitFor();
    await page.locator('.signal').click();
    await phone.getByText('Sin señal', { exact: true }).waitFor();
    for (const pending of [1, 2, 3, 4]) {
        await phone.locator('.checklist .next button').click();
        await phone.getByText(`Sin señal, por enviar: ${pending}`).waitFor();
    }
    await phone.getByRole('button', { name: 'Menos Bujía industrial' }).click();
    await phone.getByRole('button', { name: 'Terminar' }).click();
    await title(page, /anda 1 de los 2/);  // el tablero todavía no se enteró
    await page.locator('.signal').click();
    await title(page, /^La planta tiene todo lo que necesita/);
    await phone.getByText('K-202 volvió a marcha').waitFor();
    assert.match(await page.locator('.time').textContent(), /^10:30/);  // el trabajo llevó su tiempo
    await phone.getByRole('button', { name: 'Volver a lo de hoy' }).click();

    // Otra persona avisa una falla desde su celular
    await page.getByLabel('El celular de').selectOption({ label: 'Tomás Ruiz' });
    await phone.getByRole('button', { name: 'Avisar una falla' }).click();
    await phone.getByLabel('¿Qué equipo?').selectOption('AC-204');
    await phone.getByRole('button', { name: 'Se cortó una correa' }).click();
    await phone.getByRole('button', { name: 'AC-204 está parado: avisar' }).click();
    await title(page, /^Enfriamiento de gas: no hay ningún equipo en marcha/);

    // Una medición fuera de rango abre otra orden
    await phone.locator('.job:not(.done)', { hasText: 'Control' }).first().click();
    await phone.locator('.job-screen').waitFor();
    const start = phone.getByRole('button', { name: /^(Empezar|Seguir)$/ });
    if (await start.count()) await start.click();  // los lunes ya la tenía empezada
    while (await phone.locator('.checklist .next').count()) {
        const input = phone.locator('.checklist .next input');
        if (await input.count()) { await input.fill('99,5'); await input.press('Enter'); } else await phone.locator('.checklist .next button').click();
        await page.waitForTimeout(100);
    }
    await phone.getByRole('button', { name: 'Terminar' }).click();
    await phone.getByText(/^Se abrió una orden por/).first().waitFor();

    // La semana: el sistema reparte, y una tarjeta se cambia de día arrastrándola
    await goTo(page, 'Semana');
    await page.locator('.loose .card', { hasText: 'Revisar' }).first().waitFor();
    await page.getByRole('button', { name: 'Programar todo' }).click();
    await page.getByText(/^Se program/).waitFor();
    assert.equal(await page.locator('.loose .card', { hasText: 'Se cortó una correa' }).count(), 0);
    const row = page.getByRole('row', { name: /Tomás Ruiz/ }).getByRole('cell'), tomorrow = row.nth(1);
    const before = await tomorrow.locator('.card').count();
    await drag(page, page.locator('.week tbody .card[draggable=true]', { hasText: 'vibración' }).last(), tomorrow);
    await page.waitForFunction(count => document.querySelectorAll('.week tbody tr:last-child td:nth-of-type(2) .card').length > count, before);

    // Una orden al costado
    await page.locator('.week tbody .card a').first().click();
    const panel = page.locator('.order-panel');
    await panel.getByRole('heading', { name: 'Tareas' }).waitFor();
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });

    // Repuestos, indicadores y la hoja de vida de un equipo
    await goTo(page, 'Repuestos');
    await page.getByRole('button', { name: 'Ya llegó' }).first().click();
    await page.getByRole('row', { name: /Empaquetadura de vástago/ }).getByText(/^5/).waitFor();
    await goTo(page, 'Indicadores');
    await title(page, /fallas en el último año$/);
    await page.locator('.units').getByRole('link', { name: 'K-202' }).click();
    await title(page, 'Motocompresor 2');
    await page.locator('.history tbody tr').nth(5).waitFor();

    await pass(page, 'un día');
    await pass(page, 'una semana');
    assert.match(await page.locator('.time').textContent(), /^1\d:\d\d/);
    await goTo(page, 'Planta');
    await page.locator('.situation h1').waitFor();
    await fits(page);

    const english = await open({ viewport: { width: 1280, height: 800 }, locale: 'en-US' }, '?lang=en');
    await title(english, /^Gas compression is down to 1 of the 2 units it needs/);
    for (const name of ['Week', 'Parts', 'Indicators', 'Plant']) {
        await goTo(english, name);
        await english.locator('.board main h1').waitFor();
        // Letras que el inglés no tiene, salvo en los nombres de las personas
        const text = (await english.locator('.board').innerText()).replace(/Julián Mora|Tomás Ruiz/g, '');
        assert.doesNotMatch(text, /[áéíóúñ¿¡]/i, `Quedó algo en español en ${name}`);
        await fits(english);
    }

    const mobile = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-AR' });
    for (const name of ['Semana', 'Repuestos', 'Indicadores', 'Planta']) {
        await goTo(mobile, name);
        await mobile.locator('.board main h1').waitFor();
        await fits(mobile);
    }
    await mobile.getByRole('tab', { name: 'Celular' }).click();
    await mobile.locator('.phone h1').waitFor();
    await fits(mobile);

    assert.deepEqual(errors, []);
    console.log('La demo funciona.');
} finally {
    await browser.close();
    server.close();
}
