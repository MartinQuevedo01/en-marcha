import { readFile } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { secureHeaders } from 'hono/secure-headers';
import { streamSSE } from 'hono/streaming';
import { loadExample } from '../plant/load.ts';
import { createApi } from './api.ts';
import { hashPassword, logIn, logOut, whoIs } from './auth.ts';
import { generate } from './orders.ts';
import { connect, listen, prepare } from './postgres.ts';

const { DATABASE_URL = 'postgresql://postgres@localhost/en_marcha', PORT = '8000', PLANT_LANGUAGE = 'es', PASSWORD, SECURE_COOKIES } = process.env;
const COOKIE = 'session';
const HOUR = 3_600_000;

const { db, pool } = connect(DATABASE_URL);
await prepare(db, async tx => {
    const history = JSON.parse(await readFile(new URL('../plant/history.json', import.meta.url), 'utf8'));
    await loadExample(tx, PLANT_LANGUAGE === 'en' ? 'en' : 'es', history);
    const password = PASSWORD || Buffer.from(crypto.getRandomValues(new Uint8Array(9))).toString('base64url');
    await tx.query('UPDATE people SET password = $1', [await hashPassword(password)]);
    console.log(`Se cargó la planta de ejemplo.${PASSWORD ? '' : ` Contraseña de todos los usuarios: ${password}`}`);
});
await generate(db);
const hourly = setInterval(() => generate(db).catch(error => console.error('No se pudieron generar los preventivos:', error)), HOUR);

// ── Avisos ──────────────────────────────────────────────────
// Pasan por PostgreSQL, así que llegan a todos los tableros aunque haya más de un servidor

const listeners = new Set<() => void>();
const stopListening = await listen(DATABASE_URL, 'changed', () => { for (const tell of listeners) tell(); });

// ── Servidor ────────────────────────────────────────────────

const app = new Hono();
app.use(secureHeaders({
    contentSecurityPolicy: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], frameAncestors: ["'none'"] },
}));
app.use('/api/*', csrf(), bodyLimit({ maxSize: 100 * 1024 }));

app.get('/health', async c => {
    await db.query('SELECT 1');
    return c.json({ status: 'ok' });
});

const failures = new Map<string, { count: number; until: number }>();
app.post('/api/session', async c => {
    const { name, password }: { name?: unknown; password?: unknown } = await c.req.json<object>().catch(() => ({}));
    if (typeof name !== 'string' || typeof password !== 'string') return c.json({ error: 'invalid' }, 400);
    const key = name.trim().toLowerCase();
    const past = failures.get(key);
    if (past && past.count >= 5 && past.until > Date.now()) return c.json({ error: 'too_many' }, 429);
    const token = await logIn(db, name, password);
    if (!token) {
        const count = past && past.until > Date.now() ? past.count + 1 : 1;
        if (failures.size > 10_000) failures.clear();
        failures.set(key, { count, until: Date.now() + 60_000 });
        return c.json({ error: 'wrong_password' }, 401);
    }
    failures.delete(key);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 14 * 86_400, secure: SECURE_COOKIES === 'true' });
    return c.body(null, 204);
});
app.delete('/api/session', async c => {
    const token = getCookie(c, COOKIE);
    if (token) await logOut(db, token);
    deleteCookie(c, COOKIE, { path: '/' });
    return c.body(null, 204);
});

const person = async (c: Context) => {
    const token = getCookie(c, COOKIE);
    return token ? whoIs(db, token) : null;
};
app.get('/api/changes', async c => {
    if (!await person(c)) return c.json({ error: 'signed_out' }, 401);
    return streamSSE(c, async stream => {
        const tell = () => void stream.writeSSE({ event: 'changed', data: '' });
        listeners.add(tell);
        stream.onAbort(() => { listeners.delete(tell); });
        while (!stream.aborted) {
            await stream.writeSSE({ event: 'alive', data: '' });  // mantiene abierta la conexión
            await stream.sleep(25_000);
        }
    });
});
app.route('/api', createApi({ db, whoIs: person, changed: () => db.query("SELECT pg_notify('changed', '')") }));
app.use('*', compress(), async (c, next) => {
    await next();
    // El nombre de lo que está en `assets` cambia con su contenido, así que no vence nunca
    c.header('Cache-Control', c.req.path.startsWith('/assets/') && c.res.ok ? 'public, max-age=31536000, immutable' : 'no-cache');
}, serveStatic({ root: './dist' }));

const server = serve({ fetch: app.fetch, port: Number(PORT) }, info => console.log(`En marcha en http://localhost:${info.port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
        clearInterval(hourly);
        server.close();
        if ('closeAllConnections' in server) server.closeAllConnections();
        void Promise.all([stopListening(), pool.end()]).finally(() => process.exit(0));
    });
}
