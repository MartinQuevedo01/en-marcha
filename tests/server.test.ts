/** El servidor completo contra un PostgreSQL de verdad. Sin DATABASE_URL se saltea. */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { connect } from '../src/server/postgres.ts';
import type { Plant } from '../src/shared/views.ts';
import { at } from './setup.ts';

const url = process.env.DATABASE_URL;
const PASSWORD = 'clave de prueba';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const freePort = () => new Promise<number>(resolve => {
    const probe = createServer().listen(0, () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
    });
});

async function start(database: string) {
    const port = await freePort();
    let output = '';
    const child = spawn(process.execPath, ['src/server/main.ts'], {
        env: { ...process.env, DATABASE_URL: at(database), PORT: String(port), PASSWORD }, stdio: 'pipe',
    });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
    const address = `http://localhost:${port}`;
    for (let i = 0; i < 150; i++) {
        if (child.exitCode !== null) throw new Error(`El servidor no arrancó:\n${output}`);
        const ok = await fetch(`${address}/health`).then(r => r.ok, () => false);
        if (ok) return { child, address, output: () => output };
        await wait(200);
    }
    throw new Error(`El servidor no contesta:\n${output}`);
}
const stop = (child: ChildProcess) => new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM'); });

async function signIn(address: string, name: string, password = PASSWORD) {
    const response = await fetch(`${address}/api/session`, {
        method: 'POST', body: JSON.stringify({ name, password }), headers: { 'content-type': 'application/json', origin: address },
    });
    return { status: response.status, cookie: response.headers.get('set-cookie') ?? '' };
}

describe.skipIf(!url)('el servidor', () => {
    const database = `servidor_${randomUUID().slice(0, 8)}`;
    let admin: ReturnType<typeof connect>;
    let servers: Awaited<ReturnType<typeof start>>[];

    beforeAll(async () => {
        admin = connect(url!);
        await admin.db.query(`CREATE DATABASE ${database}`);
        servers = await Promise.all([start(database), start(database)]);  // los dos a la vez, con la base vacía
    });
    afterAll(async () => {
        await Promise.all(servers.map(s => stop(s.child)));
        await admin.db.query(`DROP DATABASE ${database} WITH (FORCE)`);
        await admin.pool.end();
    });

    test('dos que arrancan juntos con la base vacía cargan la planta una sola vez', async () => {
        expect(servers.filter(s => s.output().includes('Se cargó la planta')).length).toBe(1);
        const { cookie } = await signIn(servers[0]!.address, 'Laura Paz');
        const plant: Plant = await (await fetch(`${servers[0]!.address}/api/plant`, { headers: { cookie } })).json();
        expect(plant.areas.flatMap(a => a.duties).flatMap(d => d.equipment)).toHaveLength(19);
        expect(Math.abs(Date.parse(plant.now) - Date.now())).toBeLessThan(60_000);  // la hora es la de verdad
    });

    test('sin sesión no se ve nada, y la cookie no se puede leer desde la página', async () => {
        const { address } = servers[0]!;
        expect((await fetch(`${address}/api/plant`)).status).toBe(401);
        expect((await fetch(`${address}/api/changes`)).status).toBe(401);
        const { status, cookie } = await signIn(address, 'Nadia Vega');
        expect(status).toBe(204);
        expect(cookie).toMatch(/HttpOnly/);
        expect(cookie).toMatch(/SameSite=Lax/);
        await fetch(`${address}/api/session`, { method: 'DELETE', headers: { cookie, origin: address } });
        expect((await fetch(`${address}/api/me`, { headers: { cookie } })).status).toBe(401);
    });

    test('otro sitio no puede mandar formularios en nombre de quien tiene la sesión abierta', async () => {
        const { address } = servers[0]!;
        const { cookie } = await signIn(address, 'Laura Paz');
        const response = await fetch(`${address}/api/week`, {
            method: 'POST', headers: { cookie, origin: 'https://otro.example', 'content-type': 'text/plain' }, body: '{}',
        });
        expect(response.status).toBe(403);
    });

    test('después de cinco intentos hay que esperar', async () => {
        const { address } = servers[1]!;
        const tries = [];
        for (let i = 0; i < 6; i++) tries.push((await signIn(address, 'Julián Mora', 'mal')).status);
        expect(tries).toEqual([401, 401, 401, 401, 401, 429]);
        expect((await signIn(address, 'Julián Mora')).status).toBe(429);
        expect((await signIn(address, 'Ramiro Soto')).status).toBe(204);  // a los demás no los afecta
    });

    test('un cambio hecho en un servidor llega a los tableros del otro', async () => {
        const [first, second] = [servers[0]!.address, servers[1]!.address];
        const { cookie } = await signIn(first, 'Laura Paz');
        const changes = await fetch(`${second}/api/changes`, { headers: { cookie } });
        const reader = changes.body!.pipeThrough(new TextDecoderStream()).getReader();
        expect((await reader.read()).value).toContain('alive');
        await fetch(`${first}/api/week`, { method: 'POST', headers: { cookie, origin: first } });
        expect((await reader.read()).value).toContain('changed');
        await reader.cancel();
    });

    test('si la base corta las conexiones, el servidor se recupera solo y vuelve a avisar', async () => {
        const { address } = servers[0]!;
        const { cookie } = await signIn(address, 'Laura Paz');
        const changes = await fetch(`${address}/api/changes`, { headers: { cookie } });
        const reader = changes.body!.pipeThrough(new TextDecoderStream()).getReader();
        await reader.read();
        await admin.db.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [database]);
        expect((await reader.read()).value).toContain('changed');  // al volver avisa, por si se perdió algo
        expect((await fetch(`${address}/api/week`, { method: 'POST', headers: { cookie, origin: address } })).status).toBe(200);
        expect((await reader.read()).value).toContain('changed');
        await reader.cancel();
    });

    test('al reiniciar, todo sigue como estaba', async () => {
        const { cookie } = await signIn(servers[0]!.address, 'Laura Paz');
        const before: Plant = await (await fetch(`${servers[0]!.address}/api/plant`, { headers: { cookie } })).json();
        await stop(servers[0]!.child);
        servers[0] = await start(database);
        const after: Plant = await (await fetch(`${servers[0]!.address}/api/plant`, { headers: { cookie } })).json();
        expect(after.orders.map(o => [o.id, o.status, o.plannedFor])).toEqual(before.orders.map(o => [o.id, o.status, o.plannedFor]));
        expect(servers[0]!.output()).not.toContain('Se cargó la planta');
    });
});
