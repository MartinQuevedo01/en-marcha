import { randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { inject, onTestFinished } from 'vitest';
import { wrap } from '../src/demo/pglite.ts';
import { setClock } from '../src/plant/clock.ts';
import { createApi } from '../src/server/api.ts';
import { type Db, one, TIME_ZONE } from '../src/server/db.ts';
import { generate, type Person } from '../src/server/orders.ts';
import { connect } from '../src/server/postgres.ts';
import type { Action, Order } from '../src/shared/order.ts';
import type { Plant, State } from '../src/shared/views.ts';
import { at, TODAY } from './setup.ts';

export { TODAY };
export const LAURA = 1, RAMIRO = 2, JULIAN = 3, NADIA = 4, TOMAS = 5;

/** `08:30` de hoy, o `08:30` de otro día si se pasa la fecha. */
export const time = (hour: string, date = TODAY) => `${date}T${hour}:00-03:00`;

async function copy(): Promise<{ db: Db; close: () => Promise<unknown> }> {
    if (process.env.DATABASE_URL) {
        const name = `prueba_${randomUUID().slice(0, 8)}`;
        const admin = connect(process.env.DATABASE_URL);
        await admin.db.query(`CREATE DATABASE ${name} TEMPLATE ${inject('template')}`);
        const { db, pool } = connect(at(name));
        return { db, close: async () => { await pool.end(); await admin.db.query(`DROP DATABASE ${name}`); await admin.pool.end(); } };
    }
    const pg = new PGlite({ extensions: { btree_gist }, loadDataDir: await openAsBlob(inject('template')) });
    await pg.exec(`SET TIME ZONE '${TIME_ZONE}'`);
    return { db: wrap(pg), close: () => pg.close() };
}

/** Una copia de la planta de ejemplo, con la API por delante, para una sola prueba. */
export async function openPlant() {
    const { db, close } = await copy();
    onTestFinished(async () => { await close(); });
    const people = await db.query<Person>('SELECT id, name, role, trade FROM people');
    const told: number[] = [];
    let now = time('08:00');
    const api = createApi({
        db,
        whoIs: async c => people.find(p => p.id === Number(c.req.header('person'))),
        changed: () => told.push(1),
    });

    async function call<Body>(person: number, method: string, path: string, body?: unknown) {
        const response = await api.request(path, {
            method, headers: { person: String(person), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await response.text();
        return { status: response.status, body: (text ? JSON.parse(text) : null) as Body };
    }

    return {
        db, api, told, call,
        act: (person: number, order: number, action: Action, when?: string, id: string = randomUUID()) =>
            call<Order & { error?: string }>(person, 'POST', `/orders/${order}/actions`, { id, at: when ?? now, action }),
        /** Hace todas las tareas en orden y cierra. */
        async complete(person: number, order: Order, values: Record<number, number> = {}) {
            for (const { position, unit, low, high } of order.tasks) {
                const value = values[position] ?? (unit ? high ?? low! : undefined);
                await this.act(person, order.id, { type: 'task', position, done: true, value });
            }
            return this.act(person, order.id, { type: 'finish' });
        },
        clock(hour: string, date?: string) {
            now = time(hour, date);
            return setClock(db, new Date(now));
        },
        see: async () => (await call<Plant>(LAURA, 'GET', '/plant?days=90')).body,
        /** El único motocompresor que quedó andando después de la noche con que empieza el ejemplo. */
        lastCompressor: async () => (await one<{ tag: string }>(db, `SELECT e.tag FROM equipment e JOIN states s ON s.equipment_id = e.id
            AND upper_inf(s.during) WHERE e.kind = 'gas-compressor' AND s.state = 'running'`))!.tag,
        /** Hace vencer un preventivo: como si se hubiera hecho por última vez hace dos años. */
        async makeDue(tag: string, title: string) {
            const plan = (await one<{ id: number }>(db, 'SELECT p.id FROM plans p JOIN equipment e ON e.id = p.equipment_id WHERE e.tag = $1 AND p.title = $2', [tag, title]))!;
            await db.query("UPDATE orders SET started_at = started_at - interval '2 years', finished_at = finished_at - interval '2 years' WHERE plan_id = $1 AND status = 'done'", [plan.id]);
            await db.query("UPDATE orders SET planned_for = NULL, person_id = NULL WHERE plan_id = $1 AND status = 'open'", [plan.id]);
            await generate(db);
            return (await this.see()).orders.find(o => o.tag === tag && o.title === title)!;
        },
        async state(tag: string) {
            const found = await one<{ state: State; since: string; order_id: number | null }>(db, `
                SELECT s.state, to_char(lower(s.during), 'YYYY-MM-DD HH24:MI') AS since, s.order_id
                FROM states s JOIN equipment e ON e.id = s.equipment_id WHERE e.tag = $1 AND upper_inf(s.during)`, [tag]);
            return found!;
        },
        async stock(code: string) {
            return (await one<{ stock: number }>(db, 'SELECT stock FROM parts WHERE code = $1', [code]))!.stock;
        },
    };
}

export type TestPlant = Awaited<ReturnType<typeof openPlant>>;
