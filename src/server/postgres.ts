/** La base del servidor: un PostgreSQL de verdad. La demo usa `demo/pglite.ts`. */
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { type Db, one, TIME_ZONE } from './db.ts';

export function connect(url: string) {
    const pool = new pg.Pool({ connectionString: url, options: `-c timezone=${TIME_ZONE}` });
    pool.on('error', error => console.error('Se cortó una conexión con la base:', error.message));

    function wrap(client: pg.Pool | pg.PoolClient): Db {
        const db: Db = {
            query: async (text, params) => (await client.query(text, params)).rows,
            async transaction(work) {
                if (client !== pool) return work(db);  // ya está adentro de una
                const single = await pool.connect();
                try {
                    await single.query('BEGIN');
                    const result = await work(wrap(single));
                    await single.query('COMMIT');
                    return result;
                } catch (error) {
                    await single.query('ROLLBACK');
                    throw error;
                } finally {
                    single.release();
                }
            },
        };
        return db;
    }
    return { db: wrap(pool), pool };
}

/** Llama a `tell` cada vez que alguien avisa por ese canal. Si la conexión se corta, vuelve a intentar. */
export async function listen(url: string, channel: string, tell: () => void) {
    let client: pg.Client, isOver = false;
    async function open() {
        client = new pg.Client({ connectionString: url });
        client.on('notification', tell);
        client.on('error', () => {});  // del corte se ocupa `end`, que llega siempre
        client.on('end', () => { if (!isOver) setTimeout(open, 2000); });
        try {
            await client.connect();
            await client.query(`LISTEN ${channel}`);
            tell();  // por si hubo cambios mientras no escuchaba
        } catch { /* `end` lo intenta de nuevo */ }
    }
    await open();
    return async () => {
        isOver = true;
        await client.end();
    };
}

/**
 * La primera vez crea las tablas y las llena, todo junto o nada. Si dos servidores arrancan a la vez,
 * el candado hace que lo haga uno solo y que el otro espere.
 */
export async function prepare(db: Db, fill: (tx: Db) => Promise<unknown>) {
    const schema = await readFile(new URL('schema.sql', import.meta.url), 'utf8');
    await db.transaction(async tx => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtext('en-marcha'))");
        const found = await one<{ ready: boolean }>(tx, "SELECT to_regclass('people') IS NOT NULL AS ready");
        if (found?.ready) return;
        await tx.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
        await tx.query(schema);
        await fill(tx);
    });
}
