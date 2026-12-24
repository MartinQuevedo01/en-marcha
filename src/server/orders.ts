import { type Action, type Order, act, isOut } from '../shared/order.ts';
import { type Db, one } from './db.ts';
import { isHeldBy, putBack, takeOut } from './equipment.ts';
import { Conflict, Forbidden, NotFound } from './errors.ts';

export interface Person {
    id: number;
    name: string;
    role: 'chief' | 'technician';
    trade: string | null;
}

/** La orden completa en una sola consulta. Las pantallas y las reglas reciben la misma forma. */
export const ORDER = `
    json_build_object(
        'id', o.id, 'tag', e.tag, 'equipment', e.name, 'title', o.title, 'note', o.note,
        'planned', o.plan_id IS NOT NULL, 'failure', o.failure, 'trade', o.trade, 'minutes', o.minutes,
        'needsStop', o.needs_stop, 'status', o.status, 'dueOn', o.due_on, 'plannedFor', o.planned_for,
        'personId', o.person_id, 'createdAt', o.created_at, 'startedAt', o.started_at, 'finishedAt', o.finished_at,
        'tasks', (SELECT coalesce(json_agg(json_build_object(
                'position', t.position, 'kind', t.kind, 'text', t.text, 'unit', t.unit, 'low', t.low, 'high', t.high,
                'done', t.done, 'value', t.value) ORDER BY t.position), '[]')
            FROM order_tasks t WHERE t.order_id = o.id),
        'parts', (SELECT coalesce(json_agg(json_build_object(
                'id', p.id, 'name', p.name, 'unit', p.unit, 'quantity', q.quantity, 'stock', p.stock) ORDER BY p.name), '[]')
            FROM order_parts q JOIN parts p ON p.id = q.part_id WHERE q.order_id = o.id))`;

async function find(db: Db, id: number) {
    const row = await one<{ order: Order; equipment_id: number }>(db,
        `SELECT ${ORDER} AS order, o.equipment_id FROM orders o JOIN equipment e ON e.id = o.equipment_id WHERE o.id = $1`, [id]);
    if (!row) throw new NotFound();
    return { order: row.order, equipmentId: row.equipment_id };
}

export const REVIEW = 90;  // minutos

/** Las que hay que hacer para que el trabajo sea seguro: bloquear antes y desbloquear después. */
const TASKS = `
    INSERT INTO order_tasks (order_id, position, kind, text, unit, low, high)
    SELECT o.id, 0, 'lock', s.lock, NULL::text, NULL::numeric, NULL::numeric FROM fresh o, settings s WHERE o.needs_stop
    UNION ALL
    SELECT o.id, 1000, 'unlock', s.unlock, NULL, NULL, NULL FROM fresh o, settings s WHERE o.needs_stop`;

/** Crea los preventivos que vencen en las próximas tres semanas y corrige la fecha de los que ya estaban. */
export async function generate(db: Db) {
    await db.query(`
        UPDATE orders o SET due_on = g.due_on FROM plan_progress() g
        WHERE o.plan_id = g.plan_id AND o.status = 'open' AND o.due_on <> g.due_on`);
    const created = await db.query<{ id: number }>(`
        WITH fresh AS (
            INSERT INTO orders (equipment_id, plan_id, title, trade, minutes, needs_stop, due_on)
            SELECT p.equipment_id, p.id, p.title, p.trade, p.minutes, p.needs_stop, g.due_on
            FROM plan_progress() g JOIN plans p ON p.id = g.plan_id
            WHERE g.due_on <= clock()::date + 21 AND NOT EXISTS (
                SELECT FROM orders o WHERE o.plan_id = p.id AND o.status IN ('open', 'started', 'paused'))
            ON CONFLICT DO NOTHING
            RETURNING id, plan_id, needs_stop
        ), tasks AS (${TASKS}
            UNION ALL
            SELECT o.id, t.position, 'work', t.text, t.unit, t.low, t.high
            FROM fresh o JOIN plan_tasks t ON t.plan_id = o.plan_id
        ), parts AS (
            INSERT INTO order_parts (order_id, part_id, quantity)
            SELECT o.id, q.part_id, q.quantity FROM fresh o JOIN plan_parts q ON q.plan_id = o.plan_id
        )
        SELECT id FROM fresh`);
    return created.length;
}

/** Un equipo paró por una falla: queda fuera de servicio y se abre la orden para repararlo. */
export async function reportFailure(db: Db, person: Person, tag: string, report: {
    id: string; at: string; repair: number; note: string;
}) {
    return db.transaction(async tx => {
        const equipment = await one<{ id: number }>(tx, 'SELECT id FROM equipment WHERE tag = $1 FOR UPDATE', [tag]);
        if (!equipment) throw new NotFound();
        const known = await one<{ order_id: number }>(tx, 'SELECT order_id FROM events WHERE id = $1', [report.id]);
        if (known) return (await find(tx, known.order_id)).order;

        const at = (await one<{ at: string }>(tx, 'SELECT least($1::timestamptz, clock())::text AS at', [report.at]))!.at;
        const fresh = await one<{ id: number }>(tx, `
            WITH fresh AS (
                INSERT INTO orders (equipment_id, failure, title, note, trade, minutes, needs_stop, due_on, created_at)
                SELECT e.id, r.failure, r.title, $3, r.trade, r.minutes, true, $4::timestamptz::date, $4::timestamptz
                FROM equipment e JOIN repairs r ON r.kind = e.kind AND r.id = $2 WHERE e.id = $1
                RETURNING id, title, needs_stop
            ), tasks AS (${TASKS}
                UNION ALL
                SELECT o.id, t.position, 'work', t.text, t.unit, t.low, t.high FROM fresh o, repair_tasks t WHERE t.repair_id = $2
            ), parts AS (
                INSERT INTO order_parts (order_id, part_id, quantity)
                SELECT o.id, q.part_id, q.quantity FROM fresh o JOIN repair_parts q ON q.repair_id = $2
            )
            SELECT id FROM fresh`, [equipment.id, report.repair, report.note, at]);
        if (!fresh) throw new Conflict('wrong_repair');  // esa reparación es de otro tipo de equipo
        await tx.query('INSERT INTO events (id, order_id, person_id, at, action) VALUES ($1, $2, $3, $4, $5)',
            [report.id, fresh.id, person.id, at, JSON.stringify({ type: 'report' })]);
        await takeOut(tx, equipment.id, 'failed', at, fresh.id);
        return (await find(tx, fresh.id)).order;
    });
}

/** Aplica una acción sobre una orden. Repetirla con el mismo identificador no hace nada. */
export async function record(db: Db, person: Person, id: number, event: { id: string; at: string; action: Action }) {
    return db.transaction(async tx => {
        await tx.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [id]);  // de a uno por orden
        const { order, equipmentId } = await find(tx, id);
        const { action } = event;
        // Cancelar es de la jefatura. Lo demás, de quien hace el trabajo: la persona asignada, o la primera que la toma
        const isAllowed = action.type === 'cancel' ? person.role === 'chief'
            : person.role === 'technician' && (order.personId === null || order.personId === person.id);
        if (!isAllowed) throw new Forbidden();
        // El reloj de un celular puede estar mal: la acción no pasó en el futuro ni antes que la anterior
        const saved = await one<{ at: string }>(tx, `
            INSERT INTO events (id, order_id, person_id, at, action)
            SELECT $1, $2, $3, least(clock(), greatest($4::timestamptz, max(e.at))), $5 FROM events e WHERE e.order_id = $2
            ON CONFLICT (id) DO NOTHING RETURNING at::text AS at`,
        [event.id, id, person.id, event.at, JSON.stringify(action)]);
        if (!saved) return order;

        const next = act(order, action, saved.at);
        // Con el trabajo empezado, el equipo quedó abierto: hay que terminarlo
        if (action.type === 'cancel' && order.status === 'paused' && await isHeldBy(tx, equipmentId, id)) throw new Conflict('still_stopped');
        await save(tx, next, action);
        if (action.type === 'start') {
            if (order.personId === null) {
                await tx.query('UPDATE orders SET person_id = $2, planned_for = $3::timestamptz::date WHERE id = $1', [id, person.id, saved.at]);
            }
            if (order.needsStop) await takeOut(tx, equipmentId, 'serviced', saved.at, id);
        }
        if (action.type === 'finish') {
            await takeParts(tx, next, action.used, saved.at);
            await followUp(tx, next, equipmentId);
        }
        // Si la orden cancelada era la que lo tenía parado, fue una falsa alarma
        if (action.type === 'finish' || action.type === 'cancel') await putBack(tx, equipmentId, saved.at, id);
        return (await find(tx, id)).order;
    });
}

async function save(db: Db, order: Order, action: Action) {
    if (action.type === 'task') {
        const task = order.tasks.find(t => t.position === action.position)!;
        await db.query('UPDATE order_tasks SET done = $3, value = $4 WHERE order_id = $1 AND position = $2',
            [order.id, task.position, task.done, task.value]);
        return;
    }
    const note = 'note' in action && action.note ? action.note : 'reason' in action ? action.reason : '';
    await db.query(`
        UPDATE orders SET status = $2, started_at = $3, finished_at = $4, planned_for = $5, person_id = $6,
               note = CASE WHEN $7 = '' THEN note ELSE $7 END WHERE id = $1`,
    [order.id, order.status, order.startedAt, order.finishedAt, order.plannedFor, order.personId, note]);
}

/** Lo que se usó ya se usó: si el sistema creía que no había, el que está mal es el inventario, y se corrige. */
async function takeParts(db: Db, order: Order, used: { part: number; quantity: number }[] | undefined, at: string) {
    const list = used ?? order.parts.map(p => ({ part: p.id, quantity: p.quantity }));
    for (const { part, quantity } of list.filter(u => u.quantity > 0).sort((a, b) => a.part - b.part)) {
        const found = await one<{ stock: number }>(db, 'SELECT stock FROM parts WHERE id = $1 FOR UPDATE', [part]);
        if (!found) throw new NotFound();
        const move = 'INSERT INTO movements (part_id, quantity, reason, order_id, at) VALUES ($1, $2, $3, $4, $5)';
        if (quantity > found.stock) await db.query(move, [part, quantity - found.stock, 'count', order.id, at]);
        await db.query(move, [part, -quantity, 'used', order.id, at]);
    }
}

/** Una medición fuera de los límites no queda solo anotada: abre otra orden, para corregirla y volver a medir. */
async function followUp(db: Db, order: Order, equipmentId: number) {
    for (const task of order.tasks.filter(isOut)) {
        const limit = task.high !== null && task.value! > task.high ? `> ${task.high}` : `< ${task.low}`;
        await db.query(`
            WITH fresh AS (
                INSERT INTO orders (equipment_id, failure, title, note, trade, minutes, needs_stop, due_on)
                SELECT $1, 'PDE', review || ': ' || lower(left($2, 1)) || substr($2, 2), $3, $4, ${REVIEW}, false, clock()::date + 7 FROM settings RETURNING id
            )
            INSERT INTO order_tasks (order_id, position, text, unit, low, high)
            SELECT o.id, 1, s.fix, NULL::text, NULL::numeric, NULL::numeric FROM fresh o, settings s
            UNION ALL SELECT o.id, 2, $2, $5, $6::numeric, $7::numeric FROM fresh o`,
        [equipmentId, task.text, `${task.value} ${task.unit} (${limit}), #${order.id}`, order.trade, task.unit, task.low, task.high]);
    }
}

/** Le pone fecha y persona, o se las saca. */
export async function schedule(db: Db, id: number, slot: { person: number; date: string } | null) {
    return db.transaction(async tx => {
        await tx.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [id]);
        const { order } = await find(tx, id);
        if (order.status !== 'open' && order.status !== 'paused') throw new Conflict(order.status === 'started' ? 'working' : 'over');
        if (slot) {
            const person = await one<{ trade: string; past: boolean }>(tx,
                "SELECT trade, $2::date < clock()::date AS past FROM people WHERE id = $1 AND role = 'technician'", [slot.person, slot.date]);
            if (!person) throw new NotFound();
            if (person.trade !== order.trade) throw new Conflict('wrong_trade');
            if (person.past) throw new Conflict('past');
        }
        await tx.query('UPDATE orders SET planned_for = $2, person_id = $3 WHERE id = $1', [id, slot?.date ?? null, slot?.person ?? null]);
        return (await find(tx, id)).order;
    });
}
