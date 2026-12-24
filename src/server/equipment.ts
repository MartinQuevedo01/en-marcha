import { type Db, one } from './db.ts';
import { Conflict, NotFound } from './errors.ts';

export type State = 'running' | 'standby' | 'failed' | 'serviced';

/**
 * Hacer la orden `o` deja a su servicio `d` con menos equipos sanos de los que necesita. Si el servicio
 * tiene reserva, conviene esperar a que vuelva; si es un equipo único, no hay otra que cortar.
 */
export const CUTS = `(o.needs_stop AND s.state IN ('running', 'standby') AND d.needed >= (
    SELECT count(*) FROM equipment x JOIN states y ON y.equipment_id = x.id AND upper_inf(y.during)
    WHERE x.duty_id = d.id AND y.state IN ('running', 'standby')))`;
export const HAS_SPARE = '(d.needed < (SELECT count(*) FROM equipment x WHERE x.duty_id = d.id))';

/**
 * Cierra el estado actual y abre otro. La hora puede ser vieja, porque el aviso de un celular sin
 * señal llega tarde, pero nunca anterior a lo último que se sabe del equipo.
 */
async function setState(db: Db, equipmentId: number, state: State, at: string, orderId: number | null = null) {
    const now = await one<{ id: string; state: State; order_id: number | null; is_new: boolean; at: string }>(db, `
        SELECT id, state, order_id, $2::timestamptz <= lower(during) AS is_new, greatest($2::timestamptz, lower(during))::text AS at
        FROM states WHERE equipment_id = $1 AND upper_inf(during) FOR UPDATE`, [equipmentId, at]);
    if (!now) throw new NotFound();
    if (now.state === state && now.order_id === orderId) return;
    if (now.is_new) {
        await db.query('UPDATE states SET state = $2, order_id = $3 WHERE id = $1', [now.id, state, orderId]);
    } else {
        await db.query('UPDATE states SET during = tstzrange(lower(during), $2) WHERE id = $1', [now.id, now.at]);
        await db.query('INSERT INTO states (equipment_id, state, during, order_id) VALUES ($1, $2, tstzrange($3, NULL), $4)',
            [equipmentId, state, now.at, orderId]);
    }
}

/** Si a un servicio le faltan equipos en marcha, arranca el que lleva más tiempo en reserva. El que se acaba de parar, último. */
async function cover(db: Db, dutyId: number, justStopped: number, at: string) {
    const duty = await one<{ missing: number; spare: number | null }>(db, `
        SELECT (d.needed - count(*) FILTER (WHERE s.state = 'running'))::integer AS missing,
               (array_agg(e.id ORDER BY e.id = $2, lower(s.during)) FILTER (WHERE s.state = 'standby'))[1] AS spare
        FROM duties d JOIN equipment e ON e.duty_id = d.id JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during)
        WHERE d.id = $1 GROUP BY d.id`, [dutyId, justStopped]);
    if (duty && duty.missing > 0 && duty.spare) await setState(db, duty.spare, 'running', at);
}

async function dutyOf(db: Db, equipmentId: number) {
    const found = await one<{ duty_id: number }>(db, 'SELECT duty_id FROM equipment WHERE id = $1', [equipmentId]);
    if (!found) throw new NotFound();
    // De a un cambio por servicio: si dos equipos paran a la vez, no arrancan los dos la misma reserva
    await db.query('SELECT id FROM duties WHERE id = $1 FOR UPDATE', [found.duty_id]);
    return found.duty_id;
}

function current(db: Db, equipmentId: number) {
    return one<{ state: State; order_id: number | null }>(db,
        'SELECT state, order_id FROM states WHERE equipment_id = $1 AND upper_inf(during)', [equipmentId]);
}

/** El equipo deja de estar disponible, y si hay una reserva toma su lugar. */
export async function takeOut(db: Db, equipmentId: number, state: 'failed' | 'serviced', at: string, orderId: number) {
    const duty = await dutyOf(db, equipmentId);
    const now = await current(db, equipmentId);
    // Si ya está parado, esa parada sigue: hacer un preventivo mientras se repara no la convierte en otra
    if (now?.state === 'failed' || (now?.state === 'serviced' && state === 'serviced')) return;
    await setState(db, equipmentId, state, at, orderId);
    await cover(db, duty, equipmentId, at);
}

/** Se cerró la orden que lo tenía parado: vuelve a marcha si hace falta, y si no, queda en reserva. */
export async function putBack(db: Db, equipmentId: number, at: string, orderId: number) {
    const duty = await dutyOf(db, equipmentId);
    if ((await current(db, equipmentId))?.order_id !== orderId) return;
    // Salvo que alguien siga trabajando adentro o que tenga otra falla sin reparar
    const other = await one<{ id: number; is_failure: boolean }>(db, `
        SELECT id, failure IS NOT NULL AS is_failure FROM orders
        WHERE equipment_id = $1 AND id <> $2 AND needs_stop AND (status IN ('started', 'paused') OR status = 'open' AND failure IS NOT NULL)
        ORDER BY failure IS NULL, created_at LIMIT 1`, [equipmentId, orderId]);
    if (other) return setState(db, equipmentId, other.is_failure ? 'failed' : 'serviced', at, other.id);
    await setState(db, equipmentId, 'standby', at);
    await cover(db, duty, equipmentId, at);
}

export async function isHeldBy(db: Db, equipmentId: number, orderId: number) {
    return (await current(db, equipmentId))?.order_id === orderId;
}

/** Si andan más de los que hacen falta, descansa el que más viene andando. */
async function relieve(db: Db, dutyId: number, equipmentId: number, at: string) {
    const extra = await one<{ id: number }>(db, `
        SELECT (array_agg(e.id ORDER BY lower(s.during)) FILTER (WHERE e.id <> $2))[1] AS id
        FROM duties d JOIN equipment e ON e.duty_id = d.id JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during)
        WHERE d.id = $1 AND d.needed > 0 AND s.state = 'running' GROUP BY d.id HAVING count(*) > d.needed`, [dutyId, equipmentId]);
    if (extra?.id) await setState(db, extra.id, 'standby', at);
}

/** Alguien arrancó o paró un equipo sano. También puede avisarlo el sistema de control de la planta. */
export async function switchTo(db: Db, tag: string, state: 'running' | 'standby') {
    await db.transaction(async tx => {
        const found = await one<{ id: number; state: State; now: string }>(tx, `
            SELECT e.id, s.state, clock()::text AS now FROM equipment e
            JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) WHERE e.tag = $1`, [tag]);
        if (!found) throw new NotFound();
        if (found.state === 'failed' || found.state === 'serviced') throw new Conflict('out_of_service');
        const duty = await dutyOf(tx, found.id);
        await setState(tx, found.id, state, found.now);
        if (state === 'running') return relieve(tx, duty, found.id, found.now);
        await cover(tx, duty, found.id, found.now);
        if ((await current(tx, found.id))?.state === 'running') throw new Conflict('needed');  // no había otro que lo reemplace
    });
}
