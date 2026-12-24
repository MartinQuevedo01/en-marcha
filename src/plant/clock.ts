import type { Db } from '../server/db.ts';

/** Cambia el reloj del sistema por uno que se mueve a mano. Lo usan la demo, las pruebas y el generador de historia. */
export async function installClock(db: Db, now: Date) {
    await db.query('CREATE TABLE IF NOT EXISTS hands (now timestamptz NOT NULL)');
    await db.query('DELETE FROM hands');
    await db.query('INSERT INTO hands VALUES ($1)', [now.toISOString()]);
    await db.query("CREATE OR REPLACE FUNCTION clock() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT now FROM hands'");
}

export const setClock = (db: Db, now: Date) => db.query('UPDATE hands SET now = $1', [now.toISOString()]);

export async function restoreClock(db: Db) {
    await db.query("CREATE OR REPLACE FUNCTION clock() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT now()'");
    await db.query('DROP TABLE hands');
}

// La planta está en Argentina, que no cambia la hora: siempre tres horas detrás de UTC
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
const OFFSET = 3 * HOUR;
export const midnight = (time: number) => Math.floor((time - OFFSET) / DAY) * DAY + OFFSET;
export const weekday = (time: number) => new Date(time - OFFSET).getUTCDay();
