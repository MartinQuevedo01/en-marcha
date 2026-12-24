import type { Db } from '../server/db.ts';
import { DAY, HOUR, installClock, midnight, restoreClock, setClock, weekday } from './clock.ts';
import { REVIEW } from '../server/orders.ts';
import { AREAS, FAILURE_MODES, KINDS, type Language, PARTS, PEOPLE, SETTINGS, type Task } from './plant.ts';
import { Life } from './simulation.ts';

async function fill(db: Db, table: string, rows: Record<string, unknown>[]) {
    if (!rows.length) return;
    const columns = Object.keys(rows[0]!).join(', ');
    await db.query(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM json_populate_recordset(NULL::${table}, $1)`, [JSON.stringify(rows)]);
}

/** Las tablas que no cambian: equipos, planes, reparaciones y repuestos. */
export async function loadPlant(db: Db, language: Language) {
    const parts = Object.entries(PARTS);
    const partId = (key: string) => parts.findIndex(([k]) => k === key) + 1;
    await fill(db, 'settings', [Object.fromEntries(Object.entries(SETTINGS).map(([name, text]) => [name, text[language]]))]);
    await fill(db, 'people', PEOPLE.map((person, i) => ({ id: i + 1, ...person })));
    await fill(db, 'parts', parts.map(([, p], i) => ({
        id: i + 1, code: p.code, name: p.name[language], unit: p.unit, minimum: p.minimum, lead_days: p.lead, stock: 0,
    })));
    await fill(db, 'failure_modes', Object.entries(FAILURE_MODES).map(([code, name]) => ({ code, name: name[language] })));

    type Rows = Record<string, unknown>[];
    const areas: Rows = [], duties: Rows = [], equipment: Rows = [], plans: Rows = [], tasks: Rows = [];
    const planParts: Rows = [], repairs: Rows = [], repairTasks: Rows = [], repairParts: Rows = [];
    const steps = (list: Task[], owner: Record<string, number>) =>
        list.map(({ text, unit = null, low = null, high = null }, i) => ({ ...owner, position: i + 1, text: text[language], unit, low, high }));
    for (const area of AREAS) {
        areas.push({ id: areas.length + 1, name: area.name[language] });
        for (const duty of area.duties) {
            duties.push({ id: duties.length + 1, area_id: areas.length, name: duty.name[language], needed: duty.needed });
            for (const [tag, kind, name] of duty.units) {
                equipment.push({ id: equipment.length + 1, tag, kind, name: name[language], duty_id: duties.length });
                for (const plan of KINDS[kind]!.plans) {
                    plans.push({
                        id: plans.length + 1, equipment_id: equipment.length, title: plan.title[language], trade: plan.trade,
                        every_hours: plan.hours ?? null, every_days: plan.days ?? null, minutes: plan.minutes, needs_stop: plan.stop,
                    });
                    tasks.push(...steps(plan.tasks, { plan_id: plans.length }));
                    for (const [key, quantity] of Object.entries(plan.uses ?? {})) planParts.push({ plan_id: plans.length, part_id: partId(key), quantity });
                }
            }
        }
    }
    for (const [kind, { repairs: list }] of Object.entries(KINDS)) {
        for (const repair of list) {
            repairs.push({ id: repairs.length + 1, kind, failure: repair.failure, title: repair.title[language], trade: repair.trade, minutes: repair.minutes });
            repairTasks.push(...steps(repair.tasks, { repair_id: repairs.length }));
            for (const [key, quantity] of Object.entries(repair.uses ?? {})) repairParts.push({ repair_id: repairs.length, part_id: partId(key), quantity });
        }
    }
    for (const [table, rows] of Object.entries({
        areas, duties, equipment, plans, plan_tasks: tasks, plan_parts: planParts, repairs, repair_tasks: repairTasks, repair_parts: repairParts,
    })) await fill(db, table, rows);
}

/** Un año de la planta, sin textos: los pone quien la carga, en su idioma. Los tiempos son minutos hasta el final. */
export interface History {
    states: [equipment: number, state: string, from: number, to: number | null, order: number | null][];
    orders: [id: number, equipment: number, origin: ['plan' | 'repair', number] | ['task', number, number], note: string,
        dueDay: number, plannedDay: number | null, person: number | null, created: number, started: number | null, finished: number | null, status: string][];
    tasks: [order: number, position: number, value: number | null][];
    events: [order: number, person: number, at: number, type: string][];
    purchases: [id: number, part: number, quantity: number, orderedDay: number, expectedDay: number, received: number | null][];
    movements: [part: number, quantity: number, reason: string, order: number | null, purchase: number | null, at: number][];
}

/** `end` es la medianoche en que termina la historia. */
async function loadHistory(db: Db, history: History, end: number) {
    const time = (minutes: number | null) => (minutes === null ? null : new Date(end + minutes * 60_000).toISOString());
    const date = (day: number | null) => (day === null ? null : new Date(end + day * DAY - 3 * HOUR).toISOString().slice(0, 10));
    const plans = await db.query<{ id: number; title: string; trade: string; minutes: number; needs_stop: boolean }>('SELECT id, title, trade, minutes, needs_stop FROM plans');
    const repairs = await db.query<{ id: number; title: string; failure: string; trade: string; minutes: number }>('SELECT id, title, failure, trade, minutes FROM repairs');
    type Step = { owner: number; position: number; text: string; unit: string | null; low: string | null; high: string | null };
    const planTasks = await db.query<Step>('SELECT plan_id AS owner, * FROM plan_tasks ORDER BY plan_id, position');
    const repairTasks = await db.query<Step>('SELECT repair_id AS owner, * FROM repair_tasks ORDER BY repair_id, position');
    const [says] = await db.query<Record<keyof typeof SETTINGS, string>>('SELECT * FROM settings');
    const { lock, unlock, review, fix } = says!;
    const step = (position: number, kind: string, text: string) => ({ position, kind, text, unit: null, low: null, high: null });
    const values = new Map(history.tasks.map(([order, position, value]) => [`${order} ${position}`, value]));
    const orders = [], orderTasks: Record<string, unknown>[] = [];
    for (const [id, equipment_id, origin, note, dueDay, plannedDay, person_id, created, started, finished, status] of history.orders) {
        const plan = origin[0] === 'plan' ? plans.find(p => p.id === origin[1]) : undefined;
        const repair = origin[0] === 'repair' ? repairs.find(r => r.id === origin[1]) : undefined;
        const task = origin[0] === 'task' ? planTasks.find(t => t.owner === origin[1] && t.position === origin[2]) : undefined;
        const from = plan ?? repair ?? {
            title: `${review}: ${task!.text.charAt(0).toLowerCase()}${task!.text.slice(1)}`, trade: plans.find(p => p.id === origin[1])!.trade, minutes: REVIEW,
        };
        const needs_stop = plan?.needs_stop ?? repair !== undefined;
        orders.push({
            id, equipment_id, plan_id: plan?.id ?? null, failure: repair?.failure ?? (task ? 'PDE' : null), title: from.title, note, trade: from.trade,
            minutes: from.minutes, needs_stop, status, due_on: date(dueDay), planned_for: date(plannedDay), person_id,
            created_at: time(created), started_at: time(started), finished_at: time(finished),
        });
        const work = task ? [step(1, 'work', fix), { ...task, position: 2 }] : plan ? planTasks.filter(t => t.owner === plan.id) : repairTasks.filter(t => t.owner === repair!.id);
        const all = [
            ...(needs_stop ? [step(0, 'lock', lock)] : []),
            ...work.map(({ position, text, unit, low, high }) => ({ position, kind: 'work', text, unit, low, high })),
            ...(needs_stop ? [step(1000, 'unlock', unlock)] : []),
        ];
        for (const t of all) orderTasks.push({ order_id: id, ...t, done: status === 'done', value: values.get(`${id} ${t.position}`) ?? null });
    }
    await fill(db, 'orders', orders);
    await fill(db, 'order_tasks', orderTasks);
    await fill(db, 'states', history.states.map(([equipment_id, state, from, to, order_id]) => ({
        equipment_id, state, during: `[${time(from)},${time(to) ?? ''})`, order_id,
    })).map((row, i) => ({ id: i + 1, ...row })));
    await fill(db, 'events', history.events.map(([order_id, person_id, at, type]) => ({
        id: crypto.randomUUID(), order_id, person_id, at: time(at), received_at: time(at), action: { type },
    })));
    await fill(db, 'purchases', history.purchases.map(([id, part_id, quantity, ordered, expected, received]) => ({
        id, part_id, quantity, ordered_on: date(ordered), expected_on: date(expected), received_at: time(received),
    })));
    await fill(db, 'movements', history.movements.map(([part_id, quantity, reason, order_id, purchase_id, at], i) => ({
        id: i + 1, part_id, quantity, reason, order_id, purchase_id, at: time(at),
    })));
    await db.query(`INSERT INTO order_parts SELECT o.id, q.part_id, q.quantity FROM orders o JOIN plan_parts q ON q.plan_id = o.plan_id
        UNION ALL SELECT o.id, q.part_id, q.quantity FROM orders o JOIN equipment e ON e.id = o.equipment_id
        JOIN repairs r ON r.kind = e.kind AND r.title = o.title JOIN repair_parts q ON q.repair_id = r.id WHERE o.failure IS NOT NULL`);
    for (const table of ['orders', 'states', 'purchases', 'movements', 'people', 'equipment', 'plans', 'parts', 'repairs']) {
        await db.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT max(id) FROM ${table}))`);
    }
}

/**
 * La planta con un año de historia que termina hoy a las ocho de la mañana. La historia guardada termina
 * un domingo, para que los días de semana coincidan: los que faltan hasta hoy se simulan acá.
 * Devuelve la hora en que quedó el reloj.
 */
export async function loadExample(db: Db, language: Language, history: History, options: { keepClock?: boolean; today?: Date } = {}) {
    const today = midnight((options.today ?? new Date()).getTime());
    const sunday = today - weekday(today) * DAY;
    return db.transaction(async tx => {
        await installClock(tx, new Date(sunday));
        await loadPlant(tx, language);
        await loadHistory(tx, history, sunday);
        const life = new Life(tx, sunday, sunday / DAY);
        life.calm = true;
        await life.advance(today - 1.3 * HOUR);
        await life.openScene();
        await life.advance(today + 7.5 * HOUR);
        await setClock(tx, new Date(today + 8 * HOUR));
        if (!options.keepClock) await restoreClock(tx);
        return today + 8 * HOUR;
    });
}
