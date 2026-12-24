export interface Answer { status: number; body: unknown }

/** Cómo se le habla al sistema: por la red, o con el que corre en la misma página. */
export type Send = (method: string, path: string, body?: unknown) => Promise<Answer>;

/** El pedido no llegó: no hay señal o el servidor está caído. */
export class Unreachable extends Error {}

/** El sistema contestó que no. */
export class Rejected extends Error {
    readonly status: number;
    readonly code: string;
    constructor({ status, body }: Answer) {
        const code = String((body as { error?: string } | null)?.error ?? 'unexpected');
        super(code);
        this.status = status;
        this.code = code;
    }
}

export async function request<Body>(send: Send, method: string, path: string, body?: unknown): Promise<Body> {
    const answer = await send(method, path, body);
    if (answer.status >= 500) throw new Unreachable();
    if (answer.status >= 400) throw new Rejected(answer);
    return answer.body as Body;
}

export const overNetwork: Send = async (method, path, body) => {
    const response = await fetch(`/api${path}`, {
        method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => { throw new Unreachable(); });
    const text = await response.text();
    return { status: response.status, body: text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null };
};
