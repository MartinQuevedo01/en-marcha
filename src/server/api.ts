import { type Context, Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { Refused } from '../shared/order.ts';
import type { Db } from './db.ts';
import { switchTo } from './equipment.ts';
import { Conflict, Forbidden, NotFound } from './errors.ts';
import { type Person, record, reportFailure, schedule } from './orders.ts';
import { proposeWeek } from './planning.ts';
import { buy, receive } from './stock.ts';
import * as views from './views.ts';

export interface Options {
    db: Db;
    /** Quién hace el pedido. En el servidor sale de la cookie, y en la demo, de un encabezado. */
    whoIs(c: Context): Promise<Person | null | undefined>;
    /** Avisa que algo cambió, para que los demás tableros se actualicen. */
    changed(): unknown;
}

const id = z.coerce.number().int().positive().max(2 ** 31 - 1);
const date = z.iso.date();
const text = z.string().trim().max(500);
const quantity = z.number().int().min(0).max(100_000);
const stamp = { id: z.uuid(), at: z.iso.datetime({ offset: true }) };

const Action = z.discriminatedUnion('type', [
    z.object({ type: z.literal('start') }),
    z.object({ type: z.literal('task'), position: z.number().int().min(0), done: z.boolean(), value: z.number().optional() }),
    z.object({ type: z.literal('pause'), reason: text.min(1) }),
    z.object({ type: z.literal('finish'), note: text.optional(), used: z.array(z.object({ part: id, quantity })).max(50).optional() }),
    z.object({ type: z.literal('cancel'), reason: text.min(1) }),
]);

const read = async <Schema extends z.ZodType>(c: Context, schema: Schema): Promise<z.infer<Schema>> =>
    schema.parse(await c.req.json().catch(() => undefined));

/** La API completa. No sabe si corre en Node o adentro de un navegador. */
export function createApi({ db, whoIs, changed }: Options) {
    const api = new Hono<{ Variables: { person: Person } }>();

    api.onError((error, c) => {
        if (error instanceof Refused || error instanceof Conflict) return c.json({ error: error.code }, 409);
        if (error instanceof z.ZodError) return c.json({ error: 'invalid', details: z.flattenError(error) }, 400);
        if (error instanceof NotFound) return c.json({ error: 'not_found' }, 404);
        if (error instanceof Forbidden) return c.json({ error: 'forbidden' }, 403);
        console.error(error);
        return c.json({ error: 'unexpected' }, 500);
    });
    api.notFound(c => c.json({ error: 'not_found' }, 404));

    api.use(async (c, next) => {
        const person = await whoIs(c);
        if (!person) return c.json({ error: 'signed_out' }, 401);
        c.set('person', person);
        await next();
        if (c.req.method !== 'GET' && c.res.ok) await changed();
    });
    const chief = createMiddleware<{ Variables: { person: Person } }>(async (c, next) => {
        if (c.get('person').role !== 'chief') throw new Forbidden();
        await next();
    });

    api.get('/me', c => c.json(c.get('person')));
    api.get('/plant', async c => c.json(await views.plant(db, z.coerce.number().int().min(7).max(400).catch(90).parse(c.req.query('days')))));
    api.get('/equipment/:tag', async c => c.json(await views.equipment(db, c.req.param('tag'))));
    api.get('/orders/:id', async c => c.json(await views.order(db, id.parse(c.req.param('id')))));
    api.get('/store', async c => c.json(await views.store(db)));
    api.get('/indicators', async c => c.json(await views.indicators(db, z.coerce.number().int().min(7).max(400).catch(365).parse(c.req.query('days')))));

    api.post('/equipment/:tag/failures', async c => {
        const report = await read(c, z.object({ ...stamp, repair: id, note: text.default('') }));
        return c.json(await reportFailure(db, c.get('person'), c.req.param('tag'), report), 201);
    });
    api.post('/equipment/:tag/state', chief, async c => {
        await switchTo(db, c.req.param('tag'), (await read(c, z.object({ state: z.enum(['running', 'standby']) }))).state);
        return c.body(null, 204);
    });
    api.post('/orders/:id/actions', async c =>
        c.json(await record(db, c.get('person'), id.parse(c.req.param('id')), await read(c, z.object({ ...stamp, action: Action })))));
    api.put('/orders/:id/slot', chief, async c =>
        c.json(await schedule(db, id.parse(c.req.param('id')), await read(c, z.object({ person: id, date }).nullable()))));
    api.post('/week', chief, async c => c.json({ placed: await proposeWeek(db) }));
    api.post('/parts/:id/purchases', chief, async c =>
        c.json({ id: await buy(db, id.parse(c.req.param('id')), (await read(c, z.object({ quantity: quantity.min(1) }))).quantity) }, 201));
    api.post('/purchases/:id/receipt', async c => {
        await receive(db, id.parse(c.req.param('id')));
        return c.body(null, 204);
    });
    return api;
}
