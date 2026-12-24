import type { Area, Duty, Equipment, Person, Plant, PlantOrder } from '../shared/views.ts';
import { isWeekend } from './format.ts';

export const WORKDAY = 480;  // minutos

export interface Unit extends Equipment { duty: Duty; area: Area }

export const unitsOf = (plant: Plant): Unit[] =>
    plant.areas.flatMap(area => area.duties.flatMap(duty => duty.equipment.map(unit => ({ ...unit, duty, area }))));

export const runningIn = (duty: Duty) => duty.equipment.filter(e => e.state === 'running').length;
export const isStopped = (unit: Equipment) => unit.state === 'failed' || unit.state === 'serviced';
export const isPending = (order: PlantOrder) => order.status === 'open' || order.status === 'paused';
export const isDone = (order: PlantOrder) => order.status === 'done';

/** La orden que explica por qué está parado un equipo. */
export const reasonOf = (plant: Plant, unit: Equipment) => plant.orders.find(o => o.id === unit.life.at(-1)?.[3]);

export const personOf = (plant: Plant, order: PlantOrder) => plant.people.find(p => p.id === order.personId);

/** Los minutos de trabajo que tiene alguien ese día. */
export function loadOf(plant: Plant, person: number, date: string, except?: number) {
    return ordersOn(plant, person, date).reduce((sum, o) => sum + (o.id === except ? 0 : o.minutes), 0);
}

/** Lo que alguien tiene para un día. Lo que quedó sin hacer de días anteriores pasa a hoy. */
export const ordersOn = (plant: Plant, person: number, date: string) =>
    plant.orders.filter(o => o.personId === person && (isLeftOver(plant, o) ? plant.today : o.plannedFor) === date && o.status !== 'cancelled');

export const isLeftOver = (plant: Plant, order: PlantOrder) => order.plannedFor !== null && order.plannedFor < plant.today && order.status !== 'done';

/** Quién del oficio está más libre hoy. */
export function freest(plant: Plant, order: PlantOrder): Person | undefined {
    return plant.people.filter(p => p.trade === order.trade).sort((a, b) => loadOf(plant, a.id, plant.today) - loadOf(plant, b.id, plant.today))[0];
}

export type Obstacle = 'wrong_trade' | 'past' | 'waits' | 'weekend' | 'full';

/** Por qué no conviene poner una orden ahí. Las dos primeras las rechaza el sistema; las otras son avisos. */
export function obstacle(plant: Plant, order: PlantOrder, person: Person, date: string): Obstacle | null {
    if (person.trade !== order.trade) return 'wrong_trade';
    if (date < plant.today) return 'past';
    if (order.missing.some(m => !m.arrivesOn || m.arrivesOn >= date)) return 'waits';
    if (isWeekend(date) && order.planned) return 'weekend';
    const load = loadOf(plant, person.id, date, order.id);
    if (load > 0 && load + order.minutes > WORKDAY) return 'full';
    return null;
}

/** Cuántos preventivos ya vencieron y siguen sin hacerse. */
export const overdue = (plant: Plant) => plant.orders.filter(o => o.planned && isPending(o) && o.dueOn < plant.today);
