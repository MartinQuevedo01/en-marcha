/** Lo mínimo que hace falta de una base. Lo cumplen el PostgreSQL del servidor y el que corre en el navegador. */
export interface Db {
    query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]>;
    transaction<Result>(work: (db: Db) => Promise<Result>): Promise<Result>;
}

export const TIME_ZONE = 'America/Argentina/Buenos_Aires';

export async function one<Row>(db: Db, text: string, params?: unknown[]): Promise<Row | undefined> {
    return (await db.query<Row>(text, params))[0];
}
