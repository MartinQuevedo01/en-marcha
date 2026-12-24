/**
 * Genera history.json: vive la planta de ejemplo durante 400 días y guarda lo que pasó.
 *
 *     node src/plant/history.ts
 *
 * Hace falta volver a correrlo si cambia la planta o la simulación.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { createTables, wrap } from '../demo/pglite.ts';
import type { Db } from '../server/db.ts';
import { DAY, HOUR, installClock } from './clock.ts';
import { type History, loadPlant } from './load.ts';
import { dice, Life } from './simulation.ts';

const DAYS = 401;                                   // de un lunes a un domingo a la medianoche... un año largo
const END = Date.UTC(2026, 0, 4, 3);                // domingo 4 de enero de 2026, 0 h en la planta
const SEED = Number(process.argv[2] ?? 7);

/** Equipos en su lugar, estantes llenos y cada plan en un punto distinto de su ciclo, para que no venzan todos juntos. */
async function setUp(db: Db, start: number, random: () => number) {
    await db.query(`
        INSERT INTO states (equipment_id, state, during)
        SELECT id, CASE WHEN row_number() OVER (PARTITION BY duty_id ORDER BY id) <= needed THEN 'running' ELSE 'standby' END, tstzrange(clock(), NULL)
        FROM (SELECT e.id, e.duty_id, d.needed FROM equipment e JOIN duties d ON d.id = e.duty_id) u ORDER BY id`);
    await db.query("INSERT INTO movements (part_id, quantity, reason) SELECT id, greatest(minimum * 2, 1), 'count' FROM parts ORDER BY id");
    for (const plan of await db.query<{ id: number; every_hours: number | null; every_days: number | null }>('SELECT id, every_hours, every_days FROM plans ORDER BY id')) {
        const cycle = Math.min((plan.every_hours ?? Infinity) / 24, plan.every_days ?? Infinity) * DAY;
        await db.query(`
            INSERT INTO orders (equipment_id, plan_id, title, trade, minutes, needs_stop, status, due_on, created_at, started_at, finished_at)
            SELECT equipment_id, id, title, trade, minutes, needs_stop, 'done', $2::timestamptz::date, $2, $2, $2 FROM plans WHERE id = $1`,
        [plan.id, new Date(start - Math.min(random() * cycle, 90 * DAY)).toISOString()]);
    }
}

async function save(db: Db): Promise<History> {
    const minutes = (column: string) => `round(extract(epoch FROM ${column} - clock()) / 60)::integer`;
    const day = (column: string) => `(${column} - clock()::date)::integer`;
    const rows = async <Row>(sql: string) => (await db.query<{ row: Row }>(sql)).map(r => r.row);
    return {
        states: await rows(`SELECT json_build_array(equipment_id, state, ${minutes('lower(during)')}, ${minutes('upper(during)')}, order_id) AS row FROM states ORDER BY lower(during), id`),
        orders: await rows(`
            SELECT json_build_array(o.id, o.equipment_id, CASE WHEN o.plan_id IS NOT NULL THEN json_build_array('plan', o.plan_id)
                WHEN r.id IS NOT NULL THEN json_build_array('repair', r.id) ELSE (SELECT json_build_array('task', t.plan_id, t.position)
                    FROM plan_tasks t JOIN plans p ON p.id = t.plan_id JOIN order_tasks w ON w.text = t.text
                    WHERE p.equipment_id = o.equipment_id AND w.order_id = o.id AND w.position = 2 LIMIT 1) END,
                o.note, ${day('o.due_on')}, ${day('o.planned_for')}, o.person_id, ${minutes('o.created_at')}, ${minutes('o.started_at')}, ${minutes('o.finished_at')}, o.status) AS row
            FROM orders o JOIN equipment e ON e.id = o.equipment_id LEFT JOIN repairs r ON r.kind = e.kind AND r.title = o.title ORDER BY o.id`),
        tasks: await rows("SELECT json_build_array(order_id, position, value) AS row FROM order_tasks WHERE value IS NOT NULL ORDER BY 1::text"),
        events: await rows(`SELECT json_build_array(order_id, person_id, ${minutes('at')}, action->>'type') AS row FROM events ORDER BY at, order_id`),
        purchases: await rows(`SELECT json_build_array(id, part_id, quantity, ${day('ordered_on')}, ${day('expected_on')}, ${minutes('received_at')}) AS row FROM purchases ORDER BY id`),
        movements: await rows(`SELECT json_build_array(part_id, quantity, reason, order_id, purchase_id, ${minutes('at')}) AS row FROM movements ORDER BY id`),
    };
}

const pg = new PGlite({ extensions: { btree_gist } });
await createTables(pg, await readFile(new URL('../server/schema.sql', import.meta.url), 'utf8'));
const db = wrap(pg);
const start = END - DAYS * DAY;
await installClock(db, new Date(start));
await loadPlant(db, 'es');
await setUp(db, start, dice(SEED + 0.5));
const life = new Life(db, start, SEED);
const began = performance.now();
await life.advance(END - 30 * HOUR);   // viernes a la tarde
await life.runOut('COM-EMP');          // la empaquetadura que decía el sistema no estaba en el estante
await life.fail((await life.compressors('running')).at(-1)!, 'ELP');
await life.advance(END);
const history = await save(db);
await writeFile(new URL('history.json', import.meta.url), `${JSON.stringify(history)}\n`);
console.log(`${DAYS} días en ${Math.round((performance.now() - began) / 1000)} s:`,
    Object.entries(history).map(([name, rows]) => `${rows.length} ${name}`).join(', '));
