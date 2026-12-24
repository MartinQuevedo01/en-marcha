import type { Trade } from '../shared/order.ts';
import { type Db, one } from './db.ts';
import { CUTS, HAS_SPARE } from './equipment.ts';
import { SHORTAGES } from './stock.ts';

const WORKDAY = 480;  // minutos por persona
const HORIZON = 14;          // días

interface Pending { id: number; trade: Trade; minutes: number; urgent: boolean; ready_on: string | null; due_on: string; planned: boolean }

const addDays = (date: string, days: number) => {
    const day = new Date(`${date}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + days);
    return day.toISOString().slice(0, 10);
};
const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());

/**
 * Reparte lo que está sin programar: primero lo que tiene a la planta corta de equipos, después las
 * demás fallas y después los preventivos por vencimiento. A cada orden le toca el primer día con
 * lugar de alguien del oficio, si para entonces están los repuestos. Los preventivos van cerca de su
 * fecha, en el día más liviano: adelantarlos mucho es gastar repuestos y horas que todavía servían.
 */
export async function proposeWeek(db: Db) {
    return db.transaction(async tx => {
        const { today } = (await one<{ today: string }>(tx, `
            SELECT (clock()::date + CASE WHEN extract(hour FROM clock()) >= 16 THEN 1 ELSE 0 END)::text AS today`))!;
        const people = await tx.query<{ id: number; trade: Trade }>("SELECT id, trade FROM people WHERE role = 'technician' ORDER BY id");
        const load = new Map<string, number>();
        for (const row of await tx.query<{ person_id: number; day: string; minutes: number }>(`
            SELECT person_id, greatest(planned_for, $1::date)::text AS day, sum(minutes)::integer AS minutes FROM orders
            WHERE status IN ('open', 'started', 'paused') AND planned_for IS NOT NULL GROUP BY 1, 2`, [today])) {
            spread(load, row.person_id, row.day, row.minutes);
        }
        const pending = await tx.query<Pending>(`
            WITH short AS (${SHORTAGES})
            SELECT o.id, o.trade, o.minutes, s.state = 'failed' AND o.failure IS NOT NULL AS urgent,
                   CASE WHEN EXISTS (SELECT FROM short x WHERE x.order_id = o.id AND x.arrives_on IS NULL) THEN NULL
                        ELSE greatest($1::date, (SELECT max(x.arrives_on) + 1 FROM short x WHERE x.order_id = o.id),
                                      CASE WHEN o.plan_id IS NOT NULL THEN o.due_on - least(5, coalesce(p.every_days / 7, 5)) END)::text END AS ready_on,
                   o.due_on::text AS due_on, o.plan_id IS NOT NULL AS planned
            FROM orders o JOIN equipment e ON e.id = o.equipment_id JOIN duties d ON d.id = e.duty_id
            LEFT JOIN plans p ON p.id = o.plan_id
            JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during)
            WHERE o.status IN ('open', 'paused') AND o.planned_for IS NULL AND (o.failure IS NOT NULL OR o.due_on <= $1::date + ${HORIZON})
              AND NOT (o.plan_id IS NOT NULL AND (
                  s.state = 'failed' AND NOT o.needs_stop   -- no se controla un equipo que está parado
                  OR ${CUTS} AND ${HAS_SPARE}))             -- ni se para el último que queda andando
            ORDER BY s.state = 'failed' AND o.failure IS NOT NULL AND d.needed > (SELECT count(*) FROM equipment e2 JOIN states s2 ON s2.equipment_id = e2.id
                         AND upper_inf(s2.during) AND s2.state = 'running' WHERE e2.duty_id = d.id) DESC,
                     s.state = 'failed' AND o.failure IS NOT NULL DESC, o.due_on, o.id`, [today]);

        let placed = 0;
        for (const order of pending) {
            const slot = order.ready_on && firstSlot(order, order.ready_on, people, load);
            if (!slot) continue;
            await tx.query('UPDATE orders SET planned_for = $2, person_id = $3 WHERE id = $1', [order.id, slot.date, slot.person]);
            spread(load, slot.person, slot.date, order.minutes);
            placed++;
        }
        return placed;
    });
}

function firstSlot(order: Pending, from: string, people: { id: number; trade: Trade }[], load: Map<string, number>) {
    let best = null;
    for (let day = 0; day < HORIZON; day++) {
        const date = addDays(from, day);
        if (best && date > order.due_on) break;
        if (isWeekend(date) && !order.urgent) continue;  // por una falla se trabaja también el fin de semana
        const free = people.filter(p => p.trade === order.trade)
            .map(p => ({ person: p.id, date, used: load.get(`${p.id} ${date}`) ?? 0 }))
            .filter(s => s.used === 0 || s.used + order.minutes <= WORKDAY)
            .sort((a, b) => a.used - b.used)[0];
        if (free && !order.planned) return free;
        if (free && (!best || free.used <= best.used)) best = free;
    }
    return best;
}

/** Un trabajo de más de una jornada ocupa también los días que siguen. */
function spread(load: Map<string, number>, person: number, date: string, minutes: number) {
    for (let left = minutes, day = date; left > 0; left -= WORKDAY, day = addDays(day, 1)) {
        const key = `${person} ${day}`;
        load.set(key, (load.get(key) ?? 0) + Math.min(left, WORKDAY));
    }
}
