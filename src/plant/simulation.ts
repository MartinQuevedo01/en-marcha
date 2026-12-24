import { type Db, one } from '../server/db.ts';
import { CUTS, HAS_SPARE, switchTo } from '../server/equipment.ts';
import { generate, type Person, record, reportFailure, schedule } from '../server/orders.ts';
import { proposeWeek } from '../server/planning.ts';
import { buy, receive, SHORTAGES } from '../server/stock.ts';
import { store } from '../server/views.ts';
import { DAY, HOUR, midnight, setClock, weekday } from './clock.ts';
import { KINDS } from './plant.ts';

const MINUTE = 60_000;
const START = 8, END = 17;     // jornada
const ROTATION = 14;           // días que un equipo está en marcha antes de darle el turno al que descansa

/** Números al azar que se pueden repetir (mulberry32). */
export function dice(seed: number) {
    let state = Math.floor(seed * 1000) >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
}

interface Job { id: number; status: string; minutes: number; urgent: boolean; blocked: boolean }

/**
 * Lo que pasa en la planta cuando nadie está mirando: los equipos fallan, la gente trabaja y los repuestos
 * llegan. Usa las mismas funciones que la API, así que también sirve para probarlas durante un año entero.
 */
export class Life {
    now: number;
    /** Con jefatura, cada mañana se programa lo pendiente y se compran repuestos. Sin ella, eso queda para quien mira. */
    chief = true;
    /** Sin fallas al azar. */
    calm = false;
    /** Alguien que maneja quien mira, con el celular: la simulación no trabaja por él. */
    away: number | null = null;
    private readonly db: Db;
    private readonly random: () => number;
    private agenda: { at: number; run: () => Promise<void> }[] = [];
    private doing = new Map<number, number>();  // la orden que tiene cada persona entre manos
    private crew: Person[] = [];

    constructor(db: Db, now: number, seed: number) {
        this.db = db;
        this.now = now;
        this.random = dice(seed);
    }

    private plan(at: number, run: () => Promise<void>) {
        const index = this.agenda.findIndex(event => event.at > at);
        this.agenda.splice(index < 0 ? this.agenda.length : index, 0, { at, run });
    }

    /** Deja pasar el tiempo hasta esa hora. */
    async advance(until: number) {
        if (!this.crew.length) {
            this.crew = await this.db.query<Person>("SELECT id, name, role, trade FROM people WHERE role = 'technician' ORDER BY id");
            await this.startDay(midnight(this.now));
        }
        while (this.agenda.length && this.agenda[0]!.at <= until) {
            const event = this.agenda.shift()!;
            if (event.at > this.now) await this.moveTo(event.at);
            await event.run();
        }
        await this.moveTo(until);
    }

    private async moveTo(time: number) {
        this.now = time;
        await setClock(this.db, new Date(time));
    }

    private async startDay(day: number) {
        if (!this.calm) await this.drawFailures(day);
        this.plan(Math.max(day + 7 * HOUR, this.now), () => this.morning());
        for (const person of this.crew) {
            this.plan(Math.max(day + START * HOUR, this.now), () => this.work(person));
        }
        this.plan(day + DAY, () => this.startDay(day + DAY));
    }

    private async morning() {
        await generate(this.db);
        const due = await this.db.query<{ id: number }>('SELECT id FROM purchases WHERE received_at IS NULL AND expected_on <= clock()::date');
        for (const { id } of due) await receive(this.db, id);
        await this.rotate();
        if (!this.chief) return;
        for (const part of (await store(this.db)).parts) if (part.suggested > 0) await buy(this.db, part.id, part.suggested);
        // Los lunes se revisa la semana: lo de un equipo que anduvo más de lo previsto vence antes, y se adelanta
        if (weekday(this.now) === 1) await this.db.query(`UPDATE orders SET planned_for = NULL, person_id = NULL
            WHERE status = 'open' AND plan_id IS NOT NULL AND planned_for > greatest(due_on, clock()::date)`);
        await proposeWeek(this.db);
    }

    /** El que lleva más de dos semanas en reserva toma el lugar del que más viene andando. */
    private async rotate() {
        const turns = await this.db.query<{ tag: string }>(`
            SELECT DISTINCT ON (e.duty_id) e.tag FROM equipment e JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during)
            WHERE s.state = 'running' AND EXISTS (
                SELECT FROM equipment r JOIN states w ON w.equipment_id = r.id AND upper_inf(w.during)
                WHERE r.duty_id = e.duty_id AND w.state = 'standby' AND lower(w.during) < clock() - interval '${ROTATION} days')
            ORDER BY e.duty_id, (SELECT max(upper(x.during)) FROM states x WHERE x.equipment_id = e.id AND x.state = 'standby') NULLS FIRST, lower(s.during)`);
        for (const { tag } of turns) await switchTo(this.db, tag, 'standby');
    }

    /** Cuanto más atrasado está el mantenimiento de un equipo, más probable es que falle. */
    private async drawFailures(day: number) {
        const running = await this.db.query<{ tag: string; kind: string; wear: number }>(`
            WITH progress AS MATERIALIZED (SELECT * FROM plan_progress())
            SELECT e.tag, e.kind, coalesce(max(greatest(g.hours_run / p.every_hours, g.days_run / p.every_days)) FILTER (WHERE p.needs_stop), 0) AS wear
            FROM equipment e JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) AND s.state = 'running'
            LEFT JOIN plans p ON p.equipment_id = e.id LEFT JOIN progress g ON g.plan_id = p.id GROUP BY e.id ORDER BY e.id`);
        for (const { tag, kind, wear } of running) {
            const chance = 1 - Math.exp((-24 / KINDS[kind]!.mtbf) * Math.min(1 + 3 * Math.max(wear - 1, 0), 6));
            const luck = this.random(), at = day + this.random() * DAY;
            if (luck < chance && at > this.now) this.plan(at, () => this.fail(tag));
        }
    }

    /** Falla un equipo, si en ese momento estaba andando. */
    async fail(tag: string, failure?: string) {
        const unit = await one<{ id: number; kind: string }>(this.db, `SELECT e.id, e.kind FROM equipment e
            JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during) WHERE e.tag = $1 AND s.state = 'running'`, [tag]);
        if (!unit) return;
        const options = KINDS[unit.kind]!.repairs.filter(r => !failure || r.failure === failure);
        const urn = options.flatMap(r => Array<typeof r>(r.weight ?? 1).fill(r));  // las fallas más comunes entran más veces
        const chosen = urn[Math.floor(this.random() * urn.length)]!;
        const repair = await one<{ id: number }>(this.db, 'SELECT id FROM repairs WHERE kind = $1 AND failure = $2', [unit.kind, chosen.failure]);
        const witness = this.crew[Math.floor(this.random() * this.crew.length)]!;
        await reportFailure(this.db, witness, tag, { id: this.uuid(), at: new Date(this.now).toISOString(), repair: repair!.id, note: '' });
        if (this.chief) {
            await proposeWeek(this.db);
            await this.wake();
        }
    }

    /** Alguien programó algo: quien esté libre lo mira. */
    async wake() {
        for (const person of this.crew) await this.work(person);
    }

    /** Quien mira agarra el celular de una persona, y deja el que tenía. */
    async pickUp(person: number | null) {
        this.away = person;
        if (person !== null) this.doing.delete(person);
        await this.advance(this.now);  // si recién se abre la planta, acá empieza el día para los demás
        await this.wake();
    }

    private get isWorkday() {
        return ![0, 6].includes(weekday(this.now));
    }

    private async work(person: Person): Promise<void> {
        if (person.id === this.away || this.doing.has(person.id)) return;
        const hour = (this.now - midnight(this.now)) / HOUR;
        const jobs = await this.db.query<Job>(`
            WITH short AS (${SHORTAGES})
            SELECT o.id, o.status, s.state = 'failed' AND o.failure IS NOT NULL AS urgent,
                   o.minutes * (SELECT avg(CASE WHEN t.done THEN 0 ELSE 1 END) FROM order_tasks t WHERE t.order_id = o.id)::float8 AS minutes,
                   EXISTS (SELECT FROM short x WHERE x.order_id = o.id) OR o.failure IS NULL AND (
                       s.state = 'failed' AND NOT o.needs_stop OR ${CUTS} AND ${HAS_SPARE}) AS blocked
            FROM orders o JOIN equipment e ON e.id = o.equipment_id JOIN duties d ON d.id = e.duty_id
            JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during)
            WHERE o.person_id = $1 AND o.status IN ('open', 'started', 'paused') AND o.planned_for <= clock()::date
            ORDER BY o.status = 'started' DESC, s.state = 'failed' AND o.failure IS NOT NULL DESC, o.planned_for, o.id`, [person.id]);
        for (const job of jobs) {
            if (job.status !== 'started' && (hour < START || hour >= END - 1 || !(this.isWorkday || job.urgent))) continue;
            if (job.status !== 'started' && job.blocked) {
                await schedule(this.db, job.id, null);  // le falta un repuesto o el equipo no se puede tocar: vuelve a la lista
                continue;
            }
            if (job.status !== 'started') await this.act(person, job.id, { type: 'start' });
            const left = job.minutes * (0.8 + this.random() * 0.45) * MINUTE;
            this.doing.set(person.id, job.id);
            this.plan(this.endOfWork(left, job.urgent), () => this.finish(person, job.id));
            return;
        }
    }

    /** Lo que no entra en la jornada sigue al día siguiente. Por una falla, se queda hasta terminar. */
    private endOfWork(left: number, urgent: boolean) {
        let time = this.now;
        for (;;) {
            const day = midnight(time), close = day + (urgent ? 24 : END) * HOUR;
            if (time + left <= close) return time + left;
            left -= Math.max(close - time, 0);
            time = day + DAY + START * HOUR;
            while (!urgent && [0, 6].includes(weekday(time))) time += DAY;
        }
    }

    private async finish(person: Person, id: number) {
        if (this.doing.get(person.id) !== id) return;
        this.doing.delete(person.id);
        const order = await one<{ status: string; planned: boolean }>(this.db, 'SELECT status, plan_id IS NOT NULL AS planned FROM orders WHERE id = $1', [id]);
        if (order?.status === 'started') {
            const tasks = await this.db.query<{ position: number; unit: string | null; low: string | null; high: string | null }>(
                'SELECT position, unit, low, high FROM order_tasks WHERE order_id = $1 AND NOT done', [id]);
            for (const task of tasks) {
                await this.db.query('UPDATE order_tasks SET done = true, value = $3 WHERE order_id = $1 AND position = $2',
                    [id, task.position, task.unit && this.measure(task.low, task.high, order.planned)]);
            }
            await this.act(person, id, { type: 'finish' });
        }
        await this.work(person);
    }

    /** Un control da mal cada tanto. Después de reparar, nadie se va sin que dé bien. */
    private measure(low: string | null, high: string | null, canBeBad: boolean) {
        const isBad = this.random() < 0.02 && canBeBad, luck = this.random();
        const [min, max] = [low === null ? null : Number(low), high === null ? null : Number(high)];
        const value = min !== null && max !== null ? (isBad ? min * 0.97 : min + (max - min) * (0.2 + luck * 0.6))
            : max !== null ? max * (isBad ? 1.05 + luck * 0.2 : 0.35 + luck * 0.5)
            : min! * (isBad ? 0.9 : 1.1 + luck * 0.6);
        return Number(value.toPrecision(value < 1 ? 2 : 3));
    }

    private act(person: Person, id: number, action: { type: 'start' } | { type: 'finish' }) {
        return record(this.db, person, id, { id: this.uuid(), at: new Date(this.now).toISOString(), action });
    }

    private uuid() {
        const hex = Array.from({ length: 32 }, () => Math.floor(this.random() * 16).toString(16));
        hex[12] = '4';
        hex[16] = '89ab'[Math.floor(this.random() * 4)]!;
        return hex.join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    }

    async compressors(state: string) {
        const units = await this.db.query<{ tag: string }>(`
            SELECT e.tag FROM equipment e JOIN states s ON s.equipment_id = e.id AND upper_inf(s.during)
            WHERE e.kind = 'gas-compressor' AND s.state = $1 ORDER BY e.id`, [state]);
        return units.map(u => u.tag);
    }

    /** Se contó un repuesto y no había ninguno. */
    async runOut(code: string) {
        await this.db.query("INSERT INTO movements (part_id, quantity, reason) SELECT id, -stock, 'count' FROM parts WHERE code = $1 AND stock > 0", [code]);
    }

    /**
     * La noche anterior a la mañana con la que arranca el ejemplo. Un motocompresor ya esperaba un repuesto
     * desde hace días, y ahora para otro: la compresión queda con un equipo de los dos que necesita.
     */
    async openScene() {
        this.chief = false;
        for (const job of await this.db.query<{ id: number; person_id: number }>(`SELECT o.id, o.person_id FROM orders o
            JOIN equipment e ON e.id = o.equipment_id WHERE e.kind = 'gas-compressor' AND o.status = 'started'`)) {
            this.doing.set(job.person_id, job.id);
            await this.finish(this.crew.find(p => p.id === job.person_id)!, job.id);
        }
        await this.fail((await this.compressors('running')).at(-1)!, 'UST');
    }
}
