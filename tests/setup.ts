import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import type { TestProject } from 'vitest/node';
import { createTables, wrap } from '../src/demo/pglite.ts';
import { loadExample } from '../src/plant/load.ts';
import { connect, prepare } from '../src/server/postgres.ts';

declare module 'vitest' {
    export interface ProvidedContext { template: string }
}

/** Un miércoles cualquiera, a las ocho de la mañana. */
export const TODAY = '2026-03-11';

const url = process.env.DATABASE_URL;

/** Arma la planta una sola vez. Cada prueba trabaja en su propia copia. */
export default async function setup(project: TestProject) {
    const history = JSON.parse(await readFile(new URL('../src/plant/history.json', import.meta.url), 'utf8'));
    const example = { keepClock: true, today: new Date(`${TODAY}T12:00:00Z`) };
    if (url) {
        const name = `plantilla_${randomUUID().slice(0, 8)}`;
        const admin = connect(url);
        await admin.db.query(`CREATE DATABASE ${name}`);
        const template = connect(at(name));
        await prepare(template.db, tx => loadExample(tx, 'es', history, example));
        await template.pool.end();
        project.provide('template', name);
        return async () => {
            await admin.db.query(`DROP DATABASE ${name}`);
            await admin.pool.end();
        };
    }
    const folder = await mkdtemp(join(tmpdir(), 'en-marcha-'));
    const pg = new PGlite({ extensions: { btree_gist } });
    await createTables(pg, await readFile(new URL('../src/server/schema.sql', import.meta.url), 'utf8'));
    await loadExample(wrap(pg), 'es', history, example);
    const file = join(folder, 'planta.tar');
    await writeFile(file, new Uint8Array(await (await pg.dumpDataDir('none')).arrayBuffer()));
    await pg.close();
    project.provide('template', file);
    return () => rm(folder, { recursive: true });
}

export function at(database: string) {
    const address = new URL(url!);
    address.pathname = `/${database}`;
    return address.href;
}
