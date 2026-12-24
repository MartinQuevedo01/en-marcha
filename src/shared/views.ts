/** Lo que devuelve la API. El servidor lo arma en SQL y las pantallas lo reciben tal cual. */
import type { Action, Order, Trade } from './order.ts';

export type State = 'running' | 'standby' | 'failed' | 'serviced';

/** Un tramo en la vida de un equipo: estado, comienzo y fin en segundos, y la orden que lo explica. */
export type Stretch = [state: State, from: number, to: number, order: number | null, title: string | null];

export interface Equipment {
    id: number;
    tag: string;
    name: string;
    kind: string;
    state: State;
    since: string;
    life: Stretch[];
}

export interface Duty { id: number; name: string; needed: number; equipment: Equipment[] }
export interface Area { id: number; name: string; duties: Duty[] }
export interface Person { id: number; name: string; role: 'chief' | 'technician'; trade: Trade | null }
export interface Shortage { part: number; name: string; missing: number; arrivesOn: string | null }
export interface PlantOrder extends Order {
    missing: Shortage[];
    cuts: boolean;  // mientras se hace, el servicio queda con menos equipos de los que necesita
}

/** La planta entera: alcanza para el tablero, para programar la semana y para que el celular trabaje sin señal. */
export interface Plant {
    name: string;
    now: string;
    today: string;
    since: string;
    people: Person[];
    areas: Area[];
    orders: PlantOrder[];
    repairs: { id: number; kind: string; failure: string; title: string }[];
}

export interface Stats { failures: number; running: number; failed: number; serviced: number; hours: number }

export interface PlanProgress {
    id: number;
    title: string;
    trade: Trade;
    everyHours: number | null;
    everyDays: number | null;
    hoursRun: number;
    daysRun: number;
    lastDone: string | null;
    dueOn: string;
}

export interface HistoryItem {
    id: number;
    title: string;
    planned: boolean;
    failure: string | null;
    note: string;
    person: string | null;
    createdAt: string;
    finishedAt: string | null;
    status: Order['status'];
    stopped: number;  // horas que tuvo parado al equipo
}

export interface EquipmentSheet extends Omit<Equipment, 'life'> {
    duty: string;
    stats: Stats;
    plans: PlanProgress[];
    history: HistoryItem[];
}

export interface OrderSheet extends PlantOrder {
    events: { id: string; at: string; receivedAt: string; person: string; action: Action | { type: 'report' } }[];
}

export interface Part {
    id: number;
    code: string;
    name: string;
    unit: string;
    stock: number;
    minimum: number;
    leadDays: number;
    claimed: number;       // lo que van a usar las órdenes pendientes
    incoming: number;
    expectedOn: string | null;
    neededOn: string | null;  // la primera orden a la que no le alcanza
    suggested: number;
}

export interface Purchase { id: number; part: string; unit: string; quantity: number; orderedOn: string; expectedOn: string }
export interface Store { today: string; parts: Part[]; purchases: Purchase[] }

export interface Indicators {
    equipment: (Stats & { tag: string; name: string })[];
    duties: { name: string; hours: number }[];
    causes: { code: string; name: string; count: number; hours: number }[];
    months: { month: string; onTime: number; late: number }[];
}
