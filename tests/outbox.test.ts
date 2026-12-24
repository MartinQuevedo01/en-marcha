import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import type { Action, Order } from '../src/shared/order.ts';
import type { Plant, PlantOrder } from '../src/shared/views.ts';
import { type Send, Unreachable } from '../src/web/client.ts';
import { Outbox, type Step, withPending } from '../src/web/phone/outbox.ts';

const step = (order: number, action: Action): Step => ({ id: randomUUID(), at: '2026-03-11T11:00:00Z', order, tag: `K-${order}`, action });

/** Un celular con su memoria y un servidor que contesta lo que diga la prueba. */
function setUp(answer: (path: string, body: { id: string }) => number | 'no signal') {
    const received: string[] = [], accepted: Order[] = [], memory = new Map<string, string>();
    const send: Send = async (_, path, body) => {
        const status = answer(path, body as { id: string });
        if (status === 'no signal') throw new Unreachable();
        if (status === 200) received.push((body as { id: string }).id);
        return { status, body: status === 200 ? { id: 1 } : { error: 'forbidden' } };
    };
    const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };
    const create = () => new Outbox({ send, storage, key: 'pending', accepted: order => accepted.push(order) });
    return { outbox: create(), create, received, accepted };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

describe('lo que falta enviar', () => {
    test('sin señal se guarda, y sale en el mismo orden cuando vuelve', async () => {
        let hasSignal = false;
        const { outbox, received, accepted } = setUp(() => (hasSignal ? 200 : 'no signal'));
        const steps = [step(1, { type: 'start' }), step(1, { type: 'task', position: 0, done: true }), step(2, { type: 'start' })];
        for (const item of steps) outbox.add(item);
        await settle();
        expect(outbox.read()).toMatchObject({ isOnline: false, items: steps });

        hasSignal = true;
        await outbox.flush();
        expect(received).toEqual(steps.map(s => s.id));
        expect(outbox.read()).toMatchObject({ isOnline: true, items: [] });
        expect(accepted).toHaveLength(3);
    });

    test('sobrevive a que se apague el celular', async () => {
        const { outbox, create } = setUp(() => 'no signal');
        const item = step(1, { type: 'start' });
        outbox.add(item);
        await settle();
        expect(create().read().items).toEqual([item]);
    });

    test('si se corta justo después de enviar, manda lo mismo con el mismo identificador', async () => {
        const seen: string[] = [];
        const { outbox } = setUp((_, { id }) => { seen.push(id); return seen.length === 1 ? 'no signal' : 200; });
        outbox.add(step(1, { type: 'start' }));
        await settle();
        await outbox.flush();
        expect(seen[0]).toBe(seen[1]);
        expect(outbox.read().items).toEqual([]);
    });

    test('dos intentos a la vez no mandan nada repetido', async () => {
        const { outbox, received } = setUp(() => 200);
        outbox.add(step(1, { type: 'start' }));
        await Promise.all([outbox.flush(), outbox.flush(), outbox.flush()]);
        await settle();
        expect(received).toHaveLength(1);
    });

    test('si el sistema rechaza algo de una orden, avisa una vez y sigue con las demás', async () => {
        const { outbox, received } = setUp(path => (path.startsWith('/orders/1/') ? 403 : 200));
        outbox.add(step(1, { type: 'start' }));
        outbox.add(step(1, { type: 'task', position: 0, done: true }));
        outbox.add(step(2, { type: 'start' }));
        await settle();
        expect(outbox.read()).toMatchObject({ items: [], refusals: [{ tag: 'K-1', code: 'forbidden' }] });
        expect(received).toHaveLength(1);
        outbox.dismiss(outbox.read().refusals[0]!.id);
        expect(outbox.read().refusals).toEqual([]);
    });

    test('si se venció la sesión o el servidor falla, no se pierde nada', async () => {
        for (const status of [401, 500, 502]) {
            const { outbox } = setUp(() => status);
            outbox.add(step(1, { type: 'start' }));
            await settle();
            expect(outbox.read().items, String(status)).toHaveLength(1);
        }
    });
});

test('la pantalla muestra lo hecho aunque el sistema no se haya enterado', () => {
    const order = { id: 1, status: 'open', startedAt: null, tasks: [{ position: 0, kind: 'work', unit: null, done: false, value: null }] } as unknown as PlantOrder;
    const plant = { orders: [order, { ...order, id: 2 }] } as Plant;
    const [first, second] = withPending(plant, [
        step(1, { type: 'start' }), step(1, { type: 'task', position: 0, done: true }), step(1, { type: 'finish' }),
        step(1, { type: 'start' }),  // ya no corresponde: se ignora acá y lo decide el sistema
        step(99, { type: 'start' }),
    ]);
    expect(first).toMatchObject({ status: 'done', startedAt: '2026-03-11T11:00:00Z', tasks: [{ done: true }] });
    expect(second).toEqual({ ...order, id: 2 });
});
