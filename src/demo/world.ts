import initdbUrl from '@electric-sql/pglite/initdb.wasm?url';
import filesUrl from '@electric-sql/pglite/pglite.data?url';
import pgliteUrl from '@electric-sql/pglite/pglite.wasm?url';
import type { Language } from '../plant/plant.ts';
import type { Person } from '../shared/views.ts';
import { type Answer, type Send, Unreachable } from '../web/client.ts';
import type { Message } from './worker.ts';

/** Los archivos de la base pesan 16 MB. Se publican comprimidos y se abren acá, así bajan 5. */
async function unpack(url: string, progress: (bytes: number) => void) {
    const response = await fetch(import.meta.env.PROD ? `${url}.gz` : url);
    if (!response.ok || !response.body) throw new Unreachable();
    const counted = response.body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
        transform(chunk, controller) { progress(chunk.length); controller.enqueue(chunk); },
    }));
    return new Response(import.meta.env.PROD ? counted.pipeThrough(new DecompressionStream('gzip')) : counted);
}

/** La planta de la demo, vista desde la página. */
export class World {
    now = 0;
    people: Person[] = [];
    private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    private readonly waiting = new Map<number, { resolve: (result: never) => void; reject: (error: Error) => void }>();
    private last = 0;

    constructor() {
        this.worker.addEventListener('message', ({ data: { id, result, error } }) => {
            const { resolve, reject } = this.waiting.get(id)!;
            this.waiting.delete(id);
            if (error) reject(new Error(error)); else resolve(result as never);
        });
    }

    private call<Result>(message: Message, transfer: Transferable[] = []) {
        const id = ++this.last;
        this.worker.postMessage({ id, message }, transfer);
        return new Promise<Result>((resolve, reject) => this.waiting.set(id, { resolve, reject }));
    }

    async open(language: Language, progress: (bytes: number) => void) {
        const [pglite, initdb, files] = await Promise.all([
            unpack(pgliteUrl, progress).then(r => r.arrayBuffer()), unpack(initdbUrl, progress).then(r => r.arrayBuffer()), unpack(filesUrl, progress).then(r => r.blob()),
        ]);
        const { now, people } = await this.call<{ now: number; people: Person[] }>({ type: 'open', language, pglite, initdb, files }, [pglite, initdb]);
        this.now = now;
        this.people = people;
    }

    /** Un pedido a la API en nombre de alguien. */
    sendAs = (person: number): Send => (method, path, body) => this.call<Answer>({ type: 'request', person, method, path, body });

    /** El reloj de la página se mueve enseguida; la planta lo alcanza cuando termina de vivir ese rato. */
    advance(until: number) {
        this.now = Math.max(until, this.now);
        return this.call<void>({ type: 'advance', until });
    }

    pickUp = (person: number) => this.call<void>({ type: 'pickUp', person });
}
