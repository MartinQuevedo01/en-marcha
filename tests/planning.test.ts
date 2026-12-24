import { describe, expect, test } from 'vitest';
import type { PlantOrder, Store } from '../src/shared/views.ts';
import { JULIAN, LAURA, NADIA, openPlant, RAMIRO, type TestPlant, TODAY, TOMAS } from './plant.ts';

const TRADES: Record<number, string> = { [RAMIRO]: 'mechanical', [JULIAN]: 'mechanical', [NADIA]: 'electrical', [TOMAS]: 'instruments' };
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

async function planWeek(plant: TestPlant) {
    const { status, body } = await plant.call<{ placed: number }>(LAURA, 'POST', '/week');
    expect(status).toBe(200);
    return { placed: body.placed, orders: (await plant.see()).orders };
}

describe('programar todo', () => {
    test('primero lo que tiene a la planta corta de equipos: la falla de anoche es para hoy', async () => {
        const { orders } = await planWeek(await openPlant());
        expect(orders.find(o => o.failure === 'UST')).toMatchObject({ plannedFor: TODAY, personId: NADIA });
    });

    test('a cada orden le toca alguien del oficio, en un día hábil y sin pasarse de la jornada', async () => {
        const plant = await openPlant();
        // Todo suelto y largo: en una jornada entra una sola
        await plant.db.query("UPDATE orders SET planned_for = NULL, person_id = NULL, minutes = 300 WHERE status = 'open'");
        const { placed, orders } = await planWeek(plant);
        expect(placed).toBeGreaterThan(15);
        const load = new Map<string, number>();
        for (const o of orders.filter(o => o.plannedFor && o.status === 'open')) {
            expect(TRADES[o.personId!], o.title).toBe(o.trade);
            expect(o.plannedFor! >= TODAY).toBe(true);
            if (o.planned) expect([0, 6], `${o.tag} ${o.title}`).not.toContain(weekday(o.plannedFor!));
            const key = `${o.personId} ${o.plannedFor}`;
            load.set(key, (load.get(key) ?? 0) + o.minutes);
        }
        expect(Math.max(...load.values())).toBeLessThanOrEqual(480);
    });

    test('no para el último equipo que queda andando', async () => {
        const plant = await openPlant();
        const oil = await plant.makeDue(await plant.lastCompressor(), 'Cambio de aceite y filtros');
        expect(oil).toMatchObject({ cuts: true, plannedFor: null });
        const again = async () => (await planWeek(plant)).orders.find(o => o.id === oil.id);
        expect(await again()).toMatchObject({ plannedFor: null });
        // Cuando el otro vuelve, sí
        const repair = (await plant.see()).orders.find(o => o.failure === 'UST')!;
        await plant.act(NADIA, repair.id, { type: 'start' });
        await plant.complete(NADIA, repair);
        expect(await again()).toMatchObject({ cuts: true, plannedFor: null });  // andan dos y hacen falta dos: sigue sin haber reserva
        await plant.db.query("UPDATE states SET state = 'standby', order_id = NULL WHERE upper_inf(during) AND state = 'failed'");
        expect(await again()).toMatchObject({ cuts: false, plannedFor: TODAY });
    });

    test('espera al repuesto que está en camino, y no programa lo que nadie compró', async () => {
        const plant = await openPlant();
        const packing = (await plant.see()).orders.find(o => o.failure === 'ELP')!;
        const { arrivesOn } = packing.missing[0]!;
        await plant.call(LAURA, 'PUT', `/orders/${packing.id}/slot`, null);
        expect((await planWeek(plant)).orders.find(o => o.id === packing.id)!.plannedFor! > arrivesOn!).toBe(true);

        await plant.db.query('DELETE FROM purchases WHERE received_at IS NULL');
        await plant.call(LAURA, 'PUT', `/orders/${packing.id}/slot`, null);
        const alone = (await planWeek(plant)).orders.find(o => o.id === packing.id)!;
        expect(alone).toMatchObject({ plannedFor: null, missing: [{ name: 'Empaquetadura de vástago', missing: 1, arrivesOn: null }] });
    });

    test('por una falla se trabaja también el fin de semana', async () => {
        const plant = await openPlant();
        await plant.clock('09:00', '2026-03-14');  // sábado
        const { orders } = await planWeek(plant);
        expect(orders.find(o => o.failure === 'UST')!.plannedFor).toBe('2026-03-14');
    });

    test('a la tarde ya no se programa nada para hoy', async () => {
        const plant = await openPlant();
        await plant.clock('16:30');
        expect((await planWeek(plant)).orders.find(o => o.failure === 'UST')!.plannedFor).toBe('2026-03-12');
    });

    test('hacerlo otra vez no mueve lo que ya tenía lugar', async () => {
        const plant = await openPlant();
        const slots = (orders: PlantOrder[]) => orders.map(o => [o.id, o.plannedFor, o.personId]).sort();
        const first = await planWeek(plant), second = await planWeek(plant);
        expect(second.placed).toBe(0);
        expect(slots(second.orders)).toEqual(slots(first.orders));
    });
});

describe('programar a mano', () => {
    test('la fecha y la persona tienen que tener sentido', async () => {
        const plant = await openPlant();
        const order = (await plant.see()).orders.find(o => o.failure === 'UST')!;
        const slot = (person: number, date: string) => plant.call(LAURA, 'PUT', `/orders/${order.id}/slot`, { person, date });
        expect(await slot(RAMIRO, TODAY)).toMatchObject({ status: 409, body: { error: 'wrong_trade' } });
        expect(await slot(NADIA, '2026-03-10')).toMatchObject({ status: 409, body: { error: 'past' } });
        expect((await slot(LAURA, TODAY)).status).toBe(404);  // la jefatura no toma órdenes
        expect((await slot(NADIA, TODAY)).body).toMatchObject({ plannedFor: TODAY, personId: NADIA });
        await plant.act(NADIA, order.id, { type: 'start' });
        expect(await slot(NADIA, '2026-03-12')).toMatchObject({ status: 409, body: { error: 'working' } });
    });
});

describe('repuestos', () => {
    const store = async (plant: TestPlant) => (await plant.call<Store>(LAURA, 'GET', '/store')).body;

    test('lo que está en el estante es de la orden que se hace antes', async () => {
        const plant = await openPlant();
        await plant.db.query("INSERT INTO movements (part_id, quantity, reason) SELECT id, 160 - stock, 'count' FROM parts WHERE code = 'ACE-40'");
        const oil = (await plant.see()).orders.filter(o => o.parts.some(p => p.name === 'Aceite para motor a gas') && ['open', 'started'].includes(o.status));
        let left = 160;
        for (const o of oil) {  // vienen en el orden en que se van a hacer
            const needs = o.parts.find(p => p.name === 'Aceite para motor a gas')!.quantity;
            left -= needs;
            expect(o.missing.some(m => m.name === 'Aceite para motor a gas'), `${o.tag} ${o.title}`).toBe(left < 0);
        }
        expect(left).toBeLessThan(0);
    });

    test('sugiere comprar hasta el doble del mínimo, contando lo que ya viene en camino', async () => {
        const plant = await openPlant();
        await plant.db.query("INSERT INTO movements (part_id, quantity, reason) SELECT id, 3 - stock, 'count' FROM parts WHERE code = 'LUB-GRA'");
        const grease = async () => (await store(plant)).parts.find(p => p.code === 'LUB-GRA')!;
        const { id, minimum, claimed, suggested } = await grease();
        expect(suggested).toBe(2 * minimum - (3 - claimed));
        const { status, body } = await plant.call<{ id: number }>(LAURA, 'POST', `/parts/${id}/purchases`, { quantity: suggested });
        expect(status).toBe(201);
        expect(await grease()).toMatchObject({ suggested: 0, incoming: suggested, expectedOn: '2026-03-14' });

        expect((await plant.call(RAMIRO, 'POST', `/purchases/${body.id}/receipt`)).status).toBe(204);
        expect(await grease()).toMatchObject({ stock: 3 + suggested, incoming: 0 });
        expect(await plant.call(RAMIRO, 'POST', `/purchases/${body.id}/receipt`)).toMatchObject({ status: 409, body: { error: 'already_received' } });
        expect(await plant.stock('LUB-GRA')).toBe(3 + suggested);
    });
});
