/// <reference lib="webworker" />
/** El sistema entero adentro del navegador: PostgreSQL compilado a WebAssembly, la API y la planta que sigue viviendo. */
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import type { Hono } from 'hono';
import { DAY } from '../plant/clock.ts';
import history from '../plant/history.json';
import { type History, loadExample } from '../plant/load.ts';
import type { Language } from '../plant/plant.ts';
import { Life } from '../plant/simulation.ts';
import { createApi } from '../server/api.ts';
import type { Person } from '../server/orders.ts';
import schema from '../server/schema.sql?raw';
import { createTables, wrap } from './pglite.ts';

export type Message =
    | { type: 'open'; language: Language; pglite: ArrayBuffer; initdb: ArrayBuffer; files: Blob }
    | { type: 'request'; person: number; method: string; path: string; body?: unknown }
    | { type: 'advance'; until: number }
    | { type: 'pickUp'; person: number };

let api: Hono<never>, life: Life;

async function open({ language, pglite, initdb, files }: Extract<Message, { type: 'open' }>) {
    const [pgliteWasmModule, initdbWasmModule] = await Promise.all([WebAssembly.compile(pglite), WebAssembly.compile(initdb)]);
    const pg = new PGlite({ extensions: { btree_gist }, pgliteWasmModule, initdbWasmModule, fsBundle: files });
    await createTables(pg, schema);
    const db = wrap(pg);
    const now = await loadExample(db, language, history as unknown as History, { keepClock: true });
    const people = await db.query<Person>('SELECT id, name, role, trade FROM people ORDER BY id');
    life = new Life(db, now, now / DAY);
    life.chief = false;  // la jefatura es quien mira
    await life.advance(now);
    api = createApi({ db, whoIs: async c => people.find(p => p.id === Number(c.req.header('person'))), changed: () => life.wake() }) as unknown as Hono<never>;
    return { now, people };
}

async function handle(message: Message) {
    switch (message.type) {
        case 'open': return open(message);
        case 'advance': return life.advance(Math.max(message.until, life.now));
        case 'pickUp': return life.pickUp(message.person);
        case 'request': {
            const { person, method, path, body } = message;
            const response = await api.request(path, { method, headers: { person: String(person) }, body: body === undefined ? undefined : JSON.stringify(body) });
            const text = await response.text();
            return { status: response.status, body: text ? JSON.parse(text) : null };
        }
    }
}

// De a un mensaje por vez y en el orden en que llegan, como si el tiempo y los pedidos hicieran una sola fila
let line: Promise<unknown> = Promise.resolve();
addEventListener('message', ({ data: { id, message } }: MessageEvent<{ id: number; message: Message }>) => {
    line = line.then(() => handle(message)).then(
        result => postMessage({ id, result }),
        (error: Error) => { console.error(error); postMessage({ id, error: error.message }); },
    );
});
