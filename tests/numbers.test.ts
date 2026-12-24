import { describe, expect, test } from 'vitest';
import { setClock } from '../src/plant/clock.ts';
import { Life } from '../src/plant/simulation.ts';
import { one } from '../src/server/db.ts';
import type { EquipmentSheet, Indicators, Plant } from '../src/shared/views.ts';
import { LAURA, openPlant, type TestPlant, time } from './plant.ts';

/** Borra la vida de un equipo y le escribe otra: cada tramo es [estado, horas]. Termina ahora. */
async function rewrite(plant: TestPlant, tag: string, stretches: [string, number][]) {
    const { id } = (await one<{ id: number }>(plant.db, 'SELECT id FROM equipment WHERE tag = $1', [tag]))!;
    await plant.db.query('DELETE FROM states WHERE equipment_id = $1', [id]);
    let ago = stretches.reduce((sum, [, hours]) => sum + hours, 0);
    for (const [i, [state, hours]] of stretches.entries()) {
        const isLast = i === stretches.length - 1;
        await plant.db.query(`INSERT INTO states (equipment_id, state, during)
            VALUES ($1, $2, tstzrange(clock() - make_interval(hours => $3), ${isLast ? 'NULL' : 'clock() - make_interval(hours => $4)'}))`,
        isLast ? [id, state, ago] : [id, state, ago, ago - hours]);
        ago -= hours;
    }
}

describe('los números', () => {
    test('salen de la vida del equipo: marcha, fallas y paradas', async () => {
        const plant = await openPlant();
        await rewrite(plant, 'V-101', [['running', 400], ['failed', 10], ['running', 300], ['serviced', 20], ['running', 100], ['failed', 30], ['running', 100]]);
        const { stats } = (await plant.call<EquipmentSheet>(LAURA, 'GET', '/equipment/V-101')).body;
        expect(stats).toEqual({ failures: 2, running: 900, failed: 40, serviced: 20, hours: 960 });
        // De acá la pantalla saca: 450 h entre fallas, 20 h por reparación y 93,75 % disponible
    });

    test('un período cuenta solo lo que pasó adentro', async () => {
        const plant = await openPlant();
        await rewrite(plant, 'V-101', [['running', 24 * 40], ['failed', 48], ['running', 24 * 29]]);
        const { equipment } = (await plant.call<Indicators>(LAURA, 'GET', '/indicators?days=30')).body;
        expect(equipment.find(e => e.tag === 'V-101')).toMatchObject({ failures: 0, running: 24 * 29, failed: 24, hours: 720 });
    });

    test('un servicio está descubierto cuando andan menos equipos de los que necesita', async () => {
        const plant = await openPlant();
        // De tres compresores hacen falta dos. Tramos de las últimas 100 horas:
        await rewrite(plant, 'K-201', [['running', 9000], ['running', 100]]);
        await rewrite(plant, 'K-202', [['running', 9000], ['failed', 30], ['running', 70]]);
        await rewrite(plant, 'K-203', [['standby', 9000], ['failed', 10], ['running', 50], ['failed', 40]]);
        const { duties } = (await plant.call<Indicators>(LAURA, 'GET', '/indicators?days=30')).body;
        // Las primeras 10 h anda uno solo. Después el K-203 cubre, y desde la hora 30 vuelve el K-202
        expect(duties.find(d => d.name === 'Compresión de gas')!.hours).toBeCloseTo(10, 5);
    });
});

describe('la planta de ejemplo', () => {
    test('un año de historia que cierra: estados sin huecos, stock igual a sus movimientos y nadie en dos lados', async () => {
        const { db } = await openPlant();
        expect(await db.query(`SELECT * FROM (SELECT equipment_id, upper(during) AS ends, lead(lower(during)) OVER (PARTITION BY equipment_id ORDER BY during) AS next
            FROM states) s WHERE ends IS DISTINCT FROM next`)).toEqual([]);
        expect(await db.query('SELECT p.code FROM parts p LEFT JOIN movements m ON m.part_id = p.id GROUP BY p.id HAVING p.stock <> coalesce(sum(m.quantity), 0)')).toEqual([]);
        expect(await db.query("SELECT o.id FROM orders o JOIN people p ON p.id = o.person_id WHERE p.trade <> o.trade")).toEqual([]);
        expect(await db.query(`SELECT a.id, b.id FROM orders a JOIN orders b ON a.person_id = b.person_id AND a.id < b.id
            WHERE a.finished_at > a.started_at AND b.finished_at > b.started_at
              AND tstzrange(a.started_at, a.finished_at) && tstzrange(b.started_at, b.finished_at)`)).toEqual([]);
    });

    test('la vida de cada equipo llega a la pantalla sin huecos, desde hace noventa días hasta ahora', async () => {
        const plant = await openPlant();
        const view = await plant.see();
        const [from, to] = [Date.parse(view.since) / 1000, Date.parse(view.now) / 1000];
        const units = view.areas.flatMap(a => a.duties).flatMap(d => d.equipment);
        expect(units).toHaveLength(19);
        for (const { tag, life, state } of units) {
            expect([life[0]![1], life.at(-1)![2], life.at(-1)![0]], tag).toEqual([from, to, state]);
            life.slice(1).forEach((stretch, i) => { expect(stretch[1], tag).toBe(life[i]![2]); });
        }
    });
});

describe('la vida simulada', () => {
    test('en seis semanas sin nadie mirando, la planta se mantiene sola y las cuentas cierran', async () => {
        const plant = await openPlant();
        const start = Date.parse(time('08:00'));
        const life = new Life(plant.db, start, 5);
        await life.advance(start + 42 * 86_400_000);
        const view: Plant = await plant.see();
        expect(view.today).toBe('2026-04-22');
        const done = (await one<{ count: number }>(plant.db, "SELECT count(*)::integer AS count FROM orders WHERE status = 'done' AND finished_at > $1::timestamptz", [new Date(start).toISOString()]))!.count;
        expect(done).toBeGreaterThan(60);
        // La compresión, que arrancó con un equipo de dos, quedó cubierta
        const compression = view.areas[0]!.duties[0]!;
        expect(compression.equipment.filter(e => e.state === 'running').length).toBe(compression.needed);
        expect(view.orders.filter(o => o.planned && o.dueOn < '2026-04-08')).toEqual([]);
        expect(await plant.db.query(`SELECT a.id, b.id FROM orders a JOIN orders b ON a.person_id = b.person_id AND a.id < b.id
            WHERE a.finished_at > a.started_at AND b.finished_at > b.started_at
              AND tstzrange(a.started_at, a.finished_at) && tstzrange(b.started_at, b.finished_at)`)).toEqual([]);
        expect(await plant.db.query('SELECT p.code FROM parts p JOIN movements m ON m.part_id = p.id GROUP BY p.id HAVING p.stock <> sum(m.quantity)')).toEqual([]);
    });

    test('no trabaja por la persona que maneja quien mira', async () => {
        const plant = await openPlant();
        const start = Date.parse(time('08:00'));
        const life = new Life(plant.db, start, 5);
        life.calm = true;
        await life.pickUp(5);
        await life.advance(start + 5 * 3_600_000);
        const mine = async () => (await plant.db.query<{ status: string }>("SELECT status FROM orders WHERE person_id = 5 AND planned_for = '2026-03-11'")).map(o => o.status);
        expect(await mine()).toEqual(['open']);
        await life.pickUp(null);
        await life.advance(start + 7 * 3_600_000);
        expect(await mine()).toEqual(['done']);
        await setClock(plant.db, new Date(start));
    });
});
