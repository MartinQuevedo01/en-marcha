/** Las reglas de una orden de trabajo. Las aplica el servidor, y también el celular mientras no tiene señal. */

export type Status = 'open' | 'started' | 'paused' | 'done' | 'cancelled';
export type Trade = 'mechanical' | 'electrical' | 'instruments';

export interface Task {
    position: number;
    kind: 'lock' | 'work' | 'unlock';
    text: string;
    unit: string | null;  // con unidad, es una medición
    low: number | null;
    high: number | null;
    done: boolean;
    value: number | null;
}

export interface OrderPart {
    id: number;
    name: string;
    unit: string;
    quantity: number;
    stock: number;
}

export interface Order {
    id: number;
    tag: string;
    equipment: string;
    title: string;
    note: string;
    planned: boolean;     // preventivo
    failure: string | null;
    trade: Trade;
    minutes: number;
    needsStop: boolean;
    status: Status;
    dueOn: string;
    plannedFor: string | null;
    personId: number | null;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    tasks: Task[];
    parts: OrderPart[];
}

export type Action =
    | { type: 'start' }
    | { type: 'task'; position: number; done: boolean; value?: number }
    | { type: 'pause'; reason: string }
    | { type: 'finish'; note?: string; used?: { part: number; quantity: number }[] }
    | { type: 'cancel'; reason: string };

export type Refusal = 'over' | 'not_started' | 'locked_first' | 'needs_value' | 'unlock_last' | 'no_task' | 'pending' | 'working';

/** La acción no corresponde. `code` dice por qué, y cada pantalla lo cuenta con sus palabras. */
export class Refused extends Error {
    readonly code: Refusal;
    constructor(code: Refusal) {
        super(code);
        this.code = code;
    }
}

export const isOut = (task: Task) =>
    task.value !== null && ((task.low !== null && task.value < task.low) || (task.high !== null && task.value > task.high));

/** La orden después de la acción. No cambia la que recibe. */
export function act(order: Order, action: Action, at: string): Order {
    if (order.status === 'done') throw new Refused('over');
    switch (action.type) {
        case 'start':
            // Una orden cancelada se puede empezar: si alguien la trabajó sin señal, el trabajo está hecho
            return { ...order, status: 'started', startedAt: order.startedAt ?? at };

        case 'task': {
            if (order.status !== 'started') throw new Refused('not_started');
            const task = order.tasks.find(t => t.position === action.position);
            if (!task) throw new Refused('no_task');
            if (action.done) check(order, task, action.value);
            const changed = { ...task, done: action.done, value: action.done ? action.value ?? null : null };
            return { ...order, tasks: order.tasks.map(t => (t === task ? changed : t)) };
        }
        case 'pause':
            if (order.status !== 'started') throw new Refused('not_started');
            return { ...order, status: 'paused' };

        case 'finish':
            if (order.status !== 'started') throw new Refused('not_started');
            if (order.tasks.some(t => !t.done)) throw new Refused('pending');
            return { ...order, status: 'done', finishedAt: at };

        case 'cancel':
            if (order.status === 'cancelled') throw new Refused('over');
            if (order.status === 'started') throw new Refused('working');
            return { ...order, status: 'cancelled', plannedFor: null, personId: null };
    }
}

function check(order: Order, task: Task, value: number | undefined) {
    // Primero se bloquea la energía, y el candado se saca recién cuando no queda nada por hacer
    if (task.kind !== 'lock' && order.tasks.some(t => t.kind === 'lock' && !t.done)) throw new Refused('locked_first');
    if (task.kind === 'unlock' && order.tasks.some(t => t !== task && !t.done)) throw new Refused('unlock_last');
    if (task.unit && (value === undefined || !Number.isFinite(value))) throw new Refused('needs_value');
}
