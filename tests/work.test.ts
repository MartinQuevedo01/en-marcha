import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { one } from '../src/server/db.ts';
import { generate } from '../src/server/orders.ts';
import type { PlantOrder } from '../src/shared/views.ts';
import { JULIAN, LAURA, NADIA, openPlant, RAMIRO, type TestPlant, time, TODAY, TOMAS } from './plant.ts';

/** La orden de la noche anterior: el K-202 se paró solo y todavía no la tiene nadie. */
const ignition = async (plant: TestPlant) => (await plant.see()).orders.find(o => o.failure === 'UST')!;

async function give(plant: TestPlant, order: PlantOrder, person: number, date = TODAY) {
    const { status } = await plant.call(LAURA, 'PUT', `/orders/${order.id}/slot`, { person, date });
    expect(status).toBe(200);
}

describe('reparar una falla', () => {
    test('de punta a punta: se programa, se hace con el celular y el equipo vuelve a marcha', async () => {
        const plant = await openPlant();
        const order = await ignition(plant), plugs = await plant.stock('ENC-BUJ');
        await give(plant, order, NADIA);
        await plant.act(NADIA, order.id, { type: 'start' }, time('08:00'));
        expect((await plant.state(order.tag)).state).toBe('failed');  // que la estén arreglando no la hace un preventivo

        await plant.clock('10:30');
        const closed = await plant.complete(NADIA, order);
        expect(closed).toMatchObject({ status: 200, body: { status: 'done' } });
        expect(await plant.state(order.tag)).toMatchObject({ state: 'running', order_id: null });
        expect(await plant.stock('ENC-BUJ')).toBe(plugs - 4);
    });

    test('mandar dos veces lo mismo no hace nada la segunda vez', async () => {
        const plant = await openPlant();
        const order = await ignition(plant), plugs = await plant.stock('ENC-BUJ');
        await give(plant, order, NADIA);
        await plant.act(NADIA, order.id, { type: 'start' });
        for (const { position } of order.tasks) await plant.act(NADIA, order.id, { type: 'task', position, done: true });
        const id = randomUUID();
        const [first, second] = [
            await plant.act(NADIA, order.id, { type: 'finish' }, time('08:00'), id),
            await plant.act(NADIA, order.id, { type: 'finish' }, time('08:00'), id),
        ];
        expect(second).toEqual(first);
        expect(await plant.stock('ENC-BUJ')).toBe(plugs - 4);
    });

    test('lo que se hizo sin señal queda con la hora en que pasó, no con la hora en que llegó', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        await give(plant, order, NADIA);
        await plant.clock('15:00');  // recién ahora vuelve la señal
        await plant.act(NADIA, order.id, { type: 'start' }, time('08:20'));
        for (const { position } of order.tasks) await plant.act(NADIA, order.id, { type: 'task', position, done: true }, time('09:00'));
        await plant.act(NADIA, order.id, { type: 'finish' }, time('10:45'));

        expect(await plant.state(order.tag)).toMatchObject({ state: 'running', since: `${TODAY} 10:45` });
        const { events } = (await plant.call<{ events: { at: string; receivedAt: string }[] }>(NADIA, 'GET', `/orders/${order.id}`)).body;
        expect(new Date(events.at(-1)!.at)).toEqual(new Date(time('10:45')));
        expect(new Date(events.at(-1)!.receivedAt)).toEqual(new Date(time('15:00')));
    });

    test('un celular con la hora mal no puede avisar cosas del futuro ni desordenar lo que pasó', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        await give(plant, order, NADIA);
        await plant.act(NADIA, order.id, { type: 'start' }, time('08:00', '2031-01-01'));
        await plant.clock('09:00');
        await plant.act(NADIA, order.id, { type: 'pause', reason: 'almuerzo' }, time('08:00', '2019-01-01'));
        const events = await plant.db.query<{ at: string }>("SELECT to_char(at, 'YYYY-MM-DD HH24:MI') AS at FROM events WHERE order_id = $1 ORDER BY received_at, at", [order.id]);
        expect(events.map(e => e.at).slice(1)).toEqual([`${TODAY} 08:00`, `${TODAY} 08:00`]);
    });

    test('cancelar una falsa alarma devuelve el equipo a marcha', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        expect((await plant.act(LAURA, order.id, { type: 'cancel', reason: 'era el sensor' })).body).toMatchObject({ status: 'cancelled', personId: null });
        expect(await plant.state(order.tag)).toMatchObject({ state: 'running', order_id: null });
    });

    test('con el trabajo a medias no se puede cancelar: el equipo quedó abierto', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        await plant.act(NADIA, order.id, { type: 'start' });
        await plant.act(NADIA, order.id, { type: 'pause', reason: 'falta un repuesto' });
        expect(await plant.act(LAURA, order.id, { type: 'cancel', reason: 'no hace falta' })).toMatchObject({ status: 409, body: { error: 'still_stopped' } });
        expect((await plant.state(order.tag)).state).toBe('failed');
    });

    test('dos fallas en el mismo equipo: reparar una no lo da por sano', async () => {
        const plant = await openPlant();
        const first = await ignition(plant);
        const other = (await plant.see()).repairs.find(r => r.kind === 'gas-compressor' && r.failure === 'VIB')!;
        const second = (await plant.call<PlantOrder>(TOMAS, 'POST', `/equipment/${first.tag}/failures`, { id: randomUUID(), at: time('08:00'), repair: other.id })).body;
        await plant.act(NADIA, first.id, { type: 'start' });
        await plant.clock('10:00');
        await plant.complete(NADIA, first);
        expect(await plant.state(first.tag)).toMatchObject({ state: 'failed', order_id: second.id, since: `${TODAY} 10:00` });
    });

    test('avisar una falla para el equipo, abre la orden con sus repuestos y arranca la reserva', async () => {
        const plant = await openPlant();
        const { repairs, areas } = await plant.see();
        const pumps = areas.flatMap(a => a.duties).find(d => d.name === 'Circulación de amina')!.equipment;
        const running = pumps.find(p => p.state === 'running')!, resting = pumps.find(p => p.state === 'standby')!;
        const repair = repairs.find(r => r.kind === 'pump' && r.failure === 'ELP')!;
        const report = { id: randomUUID(), at: time('07:50'), repair: repair.id, note: 'gotea por el eje' };
        const { status, body } = await plant.call<PlantOrder>(TOMAS, 'POST', `/equipment/${running.tag}/failures`, report);

        expect(status).toBe(201);
        expect(body).toMatchObject({ tag: running.tag, failure: 'ELP', status: 'open', note: 'gotea por el eje', personId: null });
        expect(body.parts.map(p => [p.name, p.quantity])).toEqual([['Sello mecánico', 1]]);
        expect(body.tasks.map(t => t.text)).toEqual([
            'Cortá la energía y poné tu candado y tu tarjeta', 'Desarmá y cambiá el sello', 'Desalineación del acople', 'Sacá tu candado y avisá a operación',
        ]);
        expect(await plant.state(running.tag)).toMatchObject({ state: 'failed', since: `${TODAY} 07:50`, order_id: body.id });
        expect(await plant.state(resting.tag)).toMatchObject({ state: 'running', since: `${TODAY} 07:50` });

        const again = await plant.call<PlantOrder>(TOMAS, 'POST', `/equipment/${running.tag}/failures`, report);
        expect(again.body.id).toBe(body.id);
        const wrong = repairs.find(r => r.kind === 'heater')!;
        expect(await plant.call(TOMAS, 'POST', `/equipment/${resting.tag}/failures`, { ...report, id: randomUUID(), repair: wrong.id }))
            .toMatchObject({ status: 409, body: { error: 'wrong_repair' } });
    });
});

describe('un preventivo', () => {
    test('para el equipo, arranca la reserva, y al terminar queda descansando', async () => {
        const plant = await openPlant();
        const generators = (await plant.see()).areas.flatMap(a => a.duties).find(d => d.name === 'Electricidad')!.equipment;
        const running = generators.find(g => g.state === 'running')!, resting = generators.find(g => g.state === 'standby')!;
        const order = await plant.makeDue(running.tag, 'Cambio de aceite y filtros');
        await give(plant, order, RAMIRO);

        await plant.act(RAMIRO, order.id, { type: 'start' }, time('08:00'));
        expect(await plant.state(running.tag)).toMatchObject({ state: 'serviced', order_id: order.id });
        expect(await plant.state(resting.tag)).toMatchObject({ state: 'running' });
        await plant.clock('10:00');
        await plant.complete(RAMIRO, order);
        expect(await plant.state(running.tag)).toMatchObject({ state: 'standby' });
        expect(await plant.state(resting.tag)).toMatchObject({ state: 'running' });
    });

    test('una medición fuera de los límites abre otra orden', async () => {
        const plant = await openPlant();
        const order = await plant.makeDue('E-302', 'Control de ensuciamiento');
        await plant.act(TOMAS, order.id, { type: 'start' });
        await plant.complete(TOMAS, order, { 1: 1.2 });
        const follow = (await plant.see()).orders.find(o => o.tag === 'E-302' && o.failure === 'PDE')!;
        expect(follow).toMatchObject({ title: 'Revisar: caída de presión', note: `1.2 bar (> 0.8), #${order.id}`, trade: 'instruments', plannedFor: null, dueOn: '2026-03-18' });
        expect(follow.tasks.map(t => [t.text, t.high])).toEqual([['Encontrá la causa y corregila', null], ['Caída de presión', 0.8]]);
        expect((await plant.state('E-302')).state).toBe('running');  // es un aviso: el equipo sigue andando
    });

    test('dentro de los límites no abre nada', async () => {
        const plant = await openPlant();
        const order = await plant.makeDue('E-302', 'Control de ensuciamiento');
        await plant.act(TOMAS, order.id, { type: 'start' });
        await plant.complete(TOMAS, order, { 1: 0.8 });
        expect((await plant.see()).orders.filter(o => o.tag === 'E-302' && o.failure)).toEqual([]);
    });

    test('se genera una sola vez, aunque dos lo intenten al mismo tiempo', async () => {
        const plant = await openPlant();
        const live = async () => (await one<{ orders: number; plans: number }>(plant.db, `SELECT count(*)::integer AS orders, count(DISTINCT plan_id)::integer AS plans
            FROM orders WHERE plan_id IS NOT NULL AND status IN ('open', 'started', 'paused')`))!;
        const before = await live();
        await plant.clock('08:00', '2026-04-20');
        const made = await Promise.all([generate(plant.db), generate(plant.db), generate(plant.db)]);
        const after = await live();
        expect(after.orders).toBeGreaterThan(before.orders);
        expect(made.reduce((a, b) => a + b)).toBe(after.orders - before.orders);
        expect(after.plans).toBe(after.orders);
        expect(await generate(plant.db)).toBe(0);
    });

    test('vence según las horas que anduvo el equipo, no según el calendario', async () => {
        const plant = await openPlant();
        const tag = await plant.lastCompressor();
        const plan = async () => (await one<{ hours_run: number; due_on: string }>(plant.db, `
            SELECT g.hours_run, g.due_on::text AS due_on FROM plan_progress() g JOIN plans p ON p.id = g.plan_id JOIN equipment e ON e.id = p.equipment_id
            WHERE e.tag = $1 AND p.title = 'Válvulas y empaquetadura'`, [tag]))!;
        const before = await plan();
        await plant.db.query("UPDATE states SET state = 'standby' WHERE upper_inf(during) AND equipment_id = (SELECT id FROM equipment WHERE tag = $1)", [tag]);
        await plant.clock('08:00', '2026-03-21');
        const after = await plan();
        expect(after.hours_run).toBeLessThan(before.hours_run);  // diez días parado no suman
        expect(after.due_on > before.due_on).toBe(true);
    });
});

describe('dos trabajos sobre el mismo equipo', () => {
    test('aprovechar la parada de una falla no la da por terminada', async () => {
        const plant = await openPlant();
        const { tag } = (await plant.see()).orders.find(o => o.failure === 'ELP')!, before = await plant.state(tag);
        const oil = await plant.makeDue(tag, 'Cambio de aceite y filtros');
        await give(plant, oil, JULIAN);
        await plant.act(JULIAN, oil.id, { type: 'start' });
        await plant.clock('12:00');
        await plant.complete(JULIAN, oil);
        expect(before.state).toBe('failed');
        expect(await plant.state(tag)).toEqual(before);  // sigue esperando la empaquetadura
    });

    test('si terminan la reparación y otro sigue adentro, el equipo no vuelve a marcha', async () => {
        const plant = await openPlant();
        const repair = await ignition(plant), { tag } = repair, oil = await plant.makeDue(tag, 'Cambio de aceite y filtros');
        await give(plant, repair, NADIA);
        await give(plant, oil, JULIAN);
        await plant.act(JULIAN, oil.id, { type: 'start' });
        await plant.act(NADIA, repair.id, { type: 'start' });
        await plant.clock('10:00');
        await plant.complete(NADIA, repair);
        expect(await plant.state(tag)).toMatchObject({ state: 'serviced', order_id: oil.id, since: `${TODAY} 10:00` });
        await plant.clock('12:00');
        await plant.complete(JULIAN, oil);
        expect(await plant.state(tag)).toMatchObject({ state: 'running', since: `${TODAY} 12:00` });
    });
});

describe('poner en marcha y dejar en reserva', () => {
    const pumps = async (plant: TestPlant) => {
        const { equipment } = (await plant.see()).areas.flatMap(a => a.duties).find(d => d.name === 'Circulación de amina')!;
        return { running: equipment.find(e => e.state === 'running')!.tag, resting: equipment.find(e => e.state === 'standby')!.tag };
    };
    const turn = (plant: TestPlant, tag: string, state: string) => plant.call<{ error: string }>(LAURA, 'POST', `/equipment/${tag}/state`, { state });

    test('el que descansa releva al que anda, y al revés', async () => {
        const plant = await openPlant();
        const before = await pumps(plant);
        expect((await turn(plant, before.resting, 'running')).status).toBe(204);
        expect(await pumps(plant)).toEqual({ running: before.resting, resting: before.running });
        expect((await turn(plant, before.resting, 'standby')).status).toBe(204);
        expect(await pumps(plant)).toEqual(before);
    });

    test('no se deja en reserva al único que queda, ni se arranca uno roto', async () => {
        const plant = await openPlant();
        expect(await turn(plant, 'V-101', 'standby')).toMatchObject({ status: 409, body: { error: 'needed' } });
        expect((await plant.state('V-101')).state).toBe('running');
        expect(await turn(plant, (await ignition(plant)).tag, 'running')).toMatchObject({ status: 409, body: { error: 'out_of_service' } });
    });
});

describe('quién puede hacer qué', () => {
    test('nadie trabaja la orden de otro', async () => {
        const plant = await openPlant();
        const order = await plant.makeDue('E-302', 'Control de ensuciamiento');
        await give(plant, order, TOMAS);
        expect((await plant.act(NADIA, order.id, { type: 'start' })).status).toBe(403);
        expect((await plant.act(TOMAS, order.id, { type: 'start' })).status).toBe(200);
    });

    test('una orden sin dueño es de quien la empieza', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        const answers = await Promise.all([NADIA, TOMAS].map(person => plant.act(person, order.id, { type: 'start' })));
        expect(answers.map(a => a.status).sort()).toEqual([200, 403]);
        const after = (await ignition(plant));
        expect(after).toMatchObject({ status: 'started', plannedFor: TODAY });
    });

    test('programar, cancelar, comprar y cambiar la marcha es de la jefatura', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        const refused = await Promise.all([
            plant.call(NADIA, 'PUT', `/orders/${order.id}/slot`, { person: NADIA, date: TODAY }),
            plant.call(NADIA, 'POST', '/week'),
            plant.call(NADIA, 'POST', '/parts/1/purchases', { quantity: 5 }),
            plant.call(NADIA, 'POST', '/equipment/V-101/state', { state: 'standby' }),
            plant.act(NADIA, order.id, { type: 'cancel', reason: 'no quiero' }),
        ]);
        expect(refused.map(r => r.status)).toEqual([403, 403, 403, 403, 403]);
        expect(plant.told).toEqual([]);  // y no se avisa ningún cambio
        expect((await plant.call(99, 'GET', '/plant')).status).toBe(401);
    });

    test('lo que llega mal formado se rechaza antes de tocar nada', async () => {
        const plant = await openPlant();
        const order = await ignition(plant);
        const bad = [
            await plant.call(NADIA, 'POST', `/orders/${order.id}/actions`, { id: 'no', at: time('08:00'), action: { type: 'start' } }),
            await plant.call(NADIA, 'POST', `/orders/${order.id}/actions`, { id: randomUUID(), at: 'ayer', action: { type: 'start' } }),
            await plant.call(NADIA, 'POST', `/orders/${order.id}/actions`, { id: randomUUID(), at: time('08:00'), action: { type: 'explode' } }),
            await plant.call(NADIA, 'POST', '/orders/1e9/actions'),
            await plant.call(LAURA, 'PUT', `/orders/${order.id}/slot`, { person: NADIA, date: '2026-02-30' }),
            await plant.call(LAURA, 'POST', '/parts/1/purchases', { quantity: -3 }),
        ];
        expect(bad.map(b => b.status)).toEqual([400, 400, 400, 400, 400, 400]);
        expect((await plant.call(LAURA, 'GET', '/orders/999999')).status).toBe(404);
        expect((await plant.call(LAURA, 'GET', '/equipment/X-1')).status).toBe(404);
        expect((await ignition(plant)).status).toBe('open');
    });
});

describe('repuestos usados', () => {
    test('si se usó más de lo que había, se corrige el inventario en vez de frenar el trabajo', async () => {
        const plant = await openPlant();
        const order = await ignition(plant), plug = order.parts[0]!;
        await give(plant, order, NADIA);
        await plant.act(NADIA, order.id, { type: 'start' });
        for (const { position } of order.tasks) await plant.act(NADIA, order.id, { type: 'task', position, done: true });
        const { status } = await plant.act(NADIA, order.id, { type: 'finish', used: [{ part: plug.id, quantity: plug.stock + 2 }] });
        expect(status).toBe(200);
        expect(await plant.stock('ENC-BUJ')).toBe(0);
        const moves = await plant.db.query('SELECT quantity, reason FROM movements WHERE order_id = $1 ORDER BY id', [order.id]);
        expect(moves).toEqual([{ quantity: 2, reason: 'count' }, { quantity: -(plug.stock + 2), reason: 'used' }]);
    });
});
