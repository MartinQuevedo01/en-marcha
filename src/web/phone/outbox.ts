import { type Action, act, type Order, Refused } from '../../shared/order.ts';
import type { Plant, PlantOrder } from '../../shared/views.ts';
import { Rejected, request, type Send } from '../client.ts';

interface Common { id: string; at: string }
export interface Step extends Common { order: number; tag: string; action: Action }
export interface Report extends Common { tag: string; repair: number; title: string; note: string }
export type Item = Step | Report;
export interface Refusal { id: string; tag: string; code: string }
export interface State { items: Item[]; refusals: Refusal[]; isOnline: boolean }

const isStep = (item: Item): item is Step => 'order' in item;

interface Options {
    send: Send;
    storage: Pick<Storage, 'getItem' | 'setItem'>;
    /** Dónde guardarlo: cada persona tiene lo suyo, aunque compartan el celular. */
    key: string;
    /** El sistema aceptó algo y contestó cómo quedó la orden. */
    accepted(order: Order): void;
}

/**
 * Lo que la persona hizo y todavía no se envió. Queda guardado en el celular, sale en el mismo orden en que
 * pasó y cada cosa lleva su identificador: si la señal se corta justo después de enviar, se manda de nuevo
 * y el sistema sabe que ya la tenía.
 */
export class Outbox {
    private state: State;
    private readonly options: Options;
    private readonly listeners = new Set<() => void>();
    private isSending = false;

    constructor(options: Options) {
        this.options = options;
        this.state = { items: JSON.parse(options.storage.getItem(options.key) ?? '[]'), refusals: [], isOnline: true };
    }

    readonly read = () => this.state;
    readonly subscribe = (tell: () => void) => {
        this.listeners.add(tell);
        return () => { this.listeners.delete(tell); };
    };

    private change(next: Partial<State>) {
        this.state = { ...this.state, ...next };
        if (next.items) this.options.storage.setItem(this.options.key, JSON.stringify(next.items));
        for (const tell of this.listeners) tell();
    }

    add(item: Item) {
        this.change({ items: [...this.state.items, item] });
        void this.flush();
    }

    dismiss(id: string) {
        this.change({ refusals: this.state.refusals.filter(r => r.id !== id) });
    }

    /** Envía todo lo que haya, de a uno y en orden. Si no hay señal, queda para la próxima. */
    async flush() {
        if (this.isSending) return;
        this.isSending = true;
        try {
            for (let item = this.state.items[0]; item; item = this.state.items[0]) {
                const { id, at, tag } = item;
                try {
                    const order = isStep(item)
                        ? await request<Order>(this.options.send, 'POST', `/orders/${item.order}/actions`, { id, at, action: item.action })
                        : await request<Order>(this.options.send, 'POST', `/equipment/${tag}/failures`, { id, at, repair: item.repair, note: item.note });
                    this.options.accepted(order);
                    this.change({ items: this.state.items.slice(1), isOnline: true });
                } catch (error) {
                    if (!(error instanceof Rejected) || error.status === 401) {
                        this.change({ isOnline: error instanceof Rejected });
                        return;
                    }
                    // El sistema no lo aceptó: lo que seguía sobre esa orden tampoco tiene sentido
                    const refused = item, isRelated = (other: Item) => other === refused || (isStep(refused) && isStep(other) && other.order === refused.order);
                    this.change({
                        items: this.state.items.filter(other => !isRelated(other)), isOnline: true,
                        refusals: [...this.state.refusals, { id, tag, code: error.code }],
                    });
                }
            }
        } finally {
            this.isSending = false;
        }
    }
}

/** La planta como la ve quien trabaja: con lo suyo ya hecho, aunque el sistema no se haya enterado. */
export function withPending(plant: Plant, items: Item[]): PlantOrder[] {
    const orders = new Map(plant.orders.map(order => [order.id, order]));
    for (const { order: id, action, at } of items.filter(isStep)) {
        const order = orders.get(id);
        if (!order) continue;
        try {
            orders.set(id, { ...order, ...act(order, action, at) });
        } catch (error) {
            if (!(error instanceof Refused)) throw error;  // si algo cambió mientras tanto, lo resuelve el sistema al recibirlo
        }
    }
    return [...orders.values()];
}

export const pendingReports = (items: Item[]) => items.filter((item): item is Report => !isStep(item));
