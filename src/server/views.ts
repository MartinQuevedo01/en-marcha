import type { EquipmentSheet, Indicators, OrderSheet, Plant, Store } from '../shared/views.ts';
import { type Db, one } from './db.ts';
import { CUTS } from './equipment.ts';
import { NotFound } from './errors.ts';
import { ORDER } from './orders.ts';
import { SHORTAGES } from './stock.ts';

async function view<View>(db: Db, sql: string, params?: unknown[]) {
    const row = await one<{ view: View | null }>(db, sql, params);
    if (!row?.view) throw new NotFound();
    return row.view;
}

const LIVE = "o.status IN ('open', 'started', 'paused')";
const list = (what: string, order: string) => `coalesce(json_agg(${what} ORDER BY ${order}), '[]')`;
const missing = `(SELECT ${list("json_build_object('part', x.part_id, 'name', x.name, 'missing', x.missing, 'arrivesOn', x.arrives_on)", 'x.name')}
    FROM short x WHERE x.order_id = o.id)`;

export const plant = (db: Db, days: number) => view<Plant>(db, `
    WITH span AS (
        SELECT clock() AS now, date_trunc('day', clock()) - make_interval(days => $1) AS since
    ), short AS (${SHORTAGES}
    ), life AS (
        SELECT s.equipment_id, json_agg(json_build_array(
            s.state, extract(epoch FROM greatest(lower(s.during), since))::bigint, extract(epoch FROM least(upper(s.during), now))::bigint,
            s.order_id, o.title) ORDER BY lower(s.during)) AS stretches
        FROM span, states s LEFT JOIN orders o ON o.id = s.order_id
        WHERE s.during && tstzrange(since, now) GROUP BY s.equipment_id
    ), units AS (
        SELECT e.duty_id, ${list(`json_build_object('id', e.id, 'tag', e.tag, 'name', e.name, 'kind', e.kind, 'state', s.state,
            'since', lower(s.during), 'life', l.stretches)`, 'e.id')} AS items
        FROM equipment e JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) JOIN life l ON l.equipment_id = e.id
        GROUP BY e.duty_id
    ), services AS (
        SELECT d.area_id, ${list("json_build_object('id', d.id, 'name', d.name, 'needed', d.needed, 'equipment', u.items)", 'd.id')} AS items
        FROM duties d JOIN units u ON u.duty_id = d.id GROUP BY d.area_id
    )
    SELECT json_build_object(
        'name', (SELECT plant FROM settings), 'now', now, 'today', now::date, 'since', since,
        'people', (SELECT ${list("json_build_object('id', id, 'name', name, 'role', role, 'trade', trade)", 'id')} FROM people),
        'areas', (SELECT ${list("json_build_object('id', a.id, 'name', a.name, 'duties', s.items)", 'a.id')} FROM areas a JOIN services s ON s.area_id = a.id),
        'repairs', (SELECT ${list("json_build_object('id', id, 'kind', kind, 'failure', failure, 'title', title)", 'title')} FROM repairs),
        'orders', (SELECT ${list(`(${ORDER}::jsonb || jsonb_build_object('missing', ${missing}, 'cuts', ${CUTS}))`, 'o.planned_for NULLS LAST, o.due_on, o.id')}
            FROM orders o JOIN equipment e ON e.id = o.equipment_id JOIN duties d ON d.id = e.duty_id
            JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) WHERE ${LIVE} OR o.finished_at >= date_trunc('day', now))
    ) AS view FROM span`, [days]);

const STATS = `'failures', coalesce(t.failures, 0), 'running', coalesce(t.running, 0), 'failed', coalesce(t.failed, 0),
    'serviced', coalesce(t.serviced, 0), 'hours', hours(span)`;

export const equipment = (db: Db, tag: string) => view<EquipmentSheet>(db, `
    WITH year AS (
        SELECT tstzrange(greatest(clock() - interval '1 year', min(lower(during))), clock()) AS span
        FROM states s JOIN equipment e ON e.id = s.equipment_id WHERE e.tag = $1
    )
    SELECT json_build_object(
        'id', e.id, 'tag', e.tag, 'name', e.name, 'kind', e.kind, 'duty', d.name, 'state', s.state, 'since', lower(s.during),
        'stats', (SELECT json_build_object(${STATS}) FROM year LEFT JOIN equipment_stats(span) t ON t.equipment_id = e.id),
        'plans', (SELECT ${list(`json_build_object('id', p.id, 'title', p.title, 'trade', p.trade, 'everyHours', p.every_hours,
                'everyDays', p.every_days, 'hoursRun', g.hours_run, 'daysRun', g.days_run, 'lastDone', g.last_done, 'dueOn', g.due_on)`, 'g.due_on, p.id')}
            FROM plans p JOIN plan_progress() g ON g.plan_id = p.id WHERE p.equipment_id = e.id),
        'history', (SELECT ${list(`json_build_object('id', o.id, 'title', o.title, 'planned', o.plan_id IS NOT NULL, 'failure', o.failure,
                'note', o.note, 'person', w.name, 'createdAt', o.created_at, 'finishedAt', o.finished_at, 'status', o.status, 'stopped', o.stopped)`, 'o.at DESC')}
            FROM (SELECT o.*, coalesce(o.finished_at, o.created_at) AS at, (SELECT coalesce(sum(hours(x.during * tstzrange(NULL, clock()))), 0)
                    FROM states x WHERE x.order_id = o.id) AS stopped
                  FROM orders o WHERE o.equipment_id = e.id AND o.status <> 'cancelled' AND (o.status <> 'open' OR o.failure IS NOT NULL)
                  ORDER BY at DESC LIMIT 60) o LEFT JOIN people w ON w.id = o.person_id)
    ) AS view
    FROM equipment e JOIN duties d ON d.id = e.duty_id JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) WHERE e.tag = $1`, [tag]);

export const order = (db: Db, id: number) => view<OrderSheet>(db, `
    WITH short AS (${SHORTAGES})
    SELECT ${ORDER}::jsonb || jsonb_build_object('missing', ${missing}, 'cuts', ${CUTS}, 'events', (
        SELECT ${list("json_build_object('id', v.id, 'at', v.at, 'receivedAt', v.received_at, 'person', w.name, 'action', v.action)", 'v.at, v.received_at')}
        FROM events v JOIN people w ON w.id = v.person_id WHERE v.order_id = o.id)) AS view
    FROM orders o JOIN equipment e ON e.id = o.equipment_id JOIN duties d ON d.id = e.duty_id
    JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) WHERE o.id = $1`, [id]);

export const store = (db: Db) => view<Store>(db, `
    WITH short AS (${SHORTAGES}
    ), claimed AS (
        SELECT q.part_id, sum(q.quantity)::integer AS quantity FROM order_parts q JOIN orders o ON o.id = q.order_id WHERE ${LIVE} GROUP BY 1
    ), incoming AS (
        SELECT part_id, sum(quantity)::integer AS quantity, min(expected_on) AS expected_on FROM purchases WHERE received_at IS NULL GROUP BY 1
    ), late AS (
        SELECT x.part_id, min(coalesce(o.planned_for, o.due_on)) AS needed_on FROM short x JOIN orders o ON o.id = x.order_id GROUP BY 1
    ), balance AS (
        SELECT p.*, coalesce(c.quantity, 0) AS claimed, coalesce(i.quantity, 0) AS incoming, i.expected_on, l.needed_on,
               p.stock + coalesce(i.quantity, 0) - coalesce(c.quantity, 0) AS projected
        FROM parts p LEFT JOIN claimed c ON c.part_id = p.id LEFT JOIN incoming i ON i.part_id = p.id LEFT JOIN late l ON l.part_id = p.id
    )
    SELECT json_build_object(
        'today', clock()::date,
        'parts', (SELECT ${list(`json_build_object('id', id, 'code', code, 'name', name, 'unit', unit, 'stock', stock, 'minimum', minimum,
            'leadDays', lead_days, 'claimed', claimed, 'incoming', incoming, 'expectedOn', expected_on, 'neededOn', needed_on,
            'suggested', CASE WHEN projected < minimum THEN 2 * minimum - projected ELSE 0 END)`, 'projected < minimum DESC, name')} FROM balance),
        'purchases', (SELECT ${list(`json_build_object('id', b.id, 'part', p.name, 'unit', p.unit, 'quantity', b.quantity,
            'orderedOn', b.ordered_on, 'expectedOn', b.expected_on)`, 'b.expected_on, b.id')}
            FROM purchases b JOIN parts p ON p.id = b.part_id WHERE b.received_at IS NULL)
    ) AS view`);

export const indicators = (db: Db, days: number) => view<Indicators>(db, `
    WITH period AS (
        SELECT tstzrange(greatest(clock() - make_interval(days => $1), min(lower(during))), clock()) AS span FROM states
    )
    SELECT json_build_object(
        'equipment', (SELECT ${list(`json_build_object('tag', e.tag, 'name', e.name, ${STATS})`, 'coalesce(t.failed, 0) DESC, e.id')}
            FROM equipment e LEFT JOIN equipment_stats(span) t ON t.equipment_id = e.id),
        'duties', (SELECT ${list("json_build_object('name', d.name, 'hours', u.hours)", 'u.hours DESC')}
            FROM uncovered(span) u JOIN duties d ON d.id = u.duty_id WHERE u.hours > 0),
        'causes', (SELECT ${list("json_build_object('code', c.code, 'name', c.name, 'count', c.count, 'hours', c.hours)", 'c.hours DESC')}
            FROM (SELECT f.code, f.name, count(*)::integer AS count, sum(hours(s.during * span)) AS hours
                  FROM states s JOIN orders o ON o.id = s.order_id JOIN failure_modes f ON f.code = o.failure
                  WHERE s.state = 'failed' AND s.during && span GROUP BY f.code) c),
        'months', (SELECT ${list("json_build_object('month', m.month, 'onTime', m.on_time, 'late', m.late)", 'm.month')}
            FROM (SELECT to_char(o.finished_at, 'YYYY-MM') AS month, (count(*) FILTER (WHERE o.finished_at::date <= o.due_on))::integer AS on_time,
                         (count(*) FILTER (WHERE o.finished_at::date > o.due_on))::integer AS late
                  FROM orders o WHERE o.plan_id IS NOT NULL AND o.finished_at <@ span GROUP BY 1) m)
    ) AS view FROM period`, [days]);
