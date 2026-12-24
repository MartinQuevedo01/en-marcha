import type { PGlite, Transaction } from '@electric-sql/pglite';
import { type Db, TIME_ZONE } from '../server/db.ts';

/** PostgreSQL compilado a WebAssembly, con la misma interfaz que el del servidor. */
export function wrap(pg: PGlite | Transaction): Db {
    const db: Db = {
        query: async (text, params) => (await pg.query(text, params)).rows as never,
        transaction: work => ('transaction' in pg ? pg.transaction(tx => work(wrap(tx))) as never : work(db)),
    };
    return db;
}

export async function createTables(pg: PGlite, schema: string) {
    await pg.exec(`SET TIME ZONE '${TIME_ZONE}'; CREATE EXTENSION IF NOT EXISTS btree_gist; ${schema}`);
}
