import { describe, expect, test } from 'vitest';
import { type Action, act, type Order, Refused, type Task } from '../src/shared/order.ts';

const task = (position: number, rest: Partial<Task> = {}): Task =>
    ({ position, kind: 'work', text: '', unit: null, low: null, high: null, done: false, value: null, ...rest });

const order: Order = {
    id: 1, tag: 'K-201', equipment: 'Motocompresor 1', title: 'Cambio de aceite', note: '', planned: true, failure: null,
    trade: 'mechanical', minutes: 240, needsStop: true, status: 'open', dueOn: '2026-03-11', plannedFor: '2026-03-11', personId: 2,
    createdAt: '2026-03-01T08:00:00Z', startedAt: null, finishedAt: null, parts: [],
    tasks: [task(0, { kind: 'lock' }), task(1), task(2, { unit: 'mm/s', high: 7.1 }), task(1000, { kind: 'unlock' })],
};
const run = (...actions: Action[]) => actions.reduce((now, action, i) => act(now, action, `2026-03-11T0${i}:00:00Z`), order);
const done = (position: number, value?: number): Action => ({ type: 'task', position, done: true, value });
const refusal = (work: () => unknown) => {
    try { work(); } catch (error) { if (error instanceof Refused) return error.code; throw error; }
};

describe('una orden de trabajo', () => {
    test('se empieza, se hace en orden y se cierra', () => {
        const last = run({ type: 'start' }, done(0), done(1), done(2, 3.4), done(1000), { type: 'finish' });
        expect(last).toMatchObject({ status: 'done', startedAt: '2026-03-11T00:00:00Z', finishedAt: '2026-03-11T05:00:00Z' });
        expect(last.tasks[2]!.value).toBe(3.4);
        expect(order.status).toBe('open');  // la original no cambia
    });

    test('no se toca nada antes de cortar la energía y poner el candado', () => {
        expect(refusal(() => run({ type: 'start' }, done(1)))).toBe('locked_first');
    });

    test('el candado se saca recién cuando no queda nada por hacer', () => {
        expect(refusal(() => run({ type: 'start' }, done(0), done(1), done(1000)))).toBe('unlock_last');
    });

    test('una medición sin valor no está hecha', () => {
        expect(refusal(() => run({ type: 'start' }, done(0), done(2)))).toBe('needs_value');
        expect(refusal(() => run({ type: 'start' }, done(0), done(2, Number.NaN)))).toBe('needs_value');
    });

    test('desmarcar una tarea borra la medición', () => {
        const last = run({ type: 'start' }, done(0), done(2, 3.4), { type: 'task', position: 2, done: false });
        expect(last.tasks[2]).toMatchObject({ done: false, value: null });
    });

    test('no se cierra con tareas pendientes ni sin haberla empezado', () => {
        expect(refusal(() => run({ type: 'start' }, done(0), { type: 'finish' }))).toBe('pending');
        expect(refusal(() => run({ type: 'finish' }))).toBe('not_started');
        expect(refusal(() => run(done(0)))).toBe('not_started');
    });

    test('una pausa conserva la hora en que empezó', () => {
        const last = run({ type: 'start' }, { type: 'pause', reason: 'falta un repuesto' }, { type: 'start' });
        expect(last).toMatchObject({ status: 'started', startedAt: '2026-03-11T00:00:00Z' });
    });

    test('no se cancela mientras alguien la trabaja, y cancelada se puede retomar', () => {
        expect(refusal(() => run({ type: 'start' }, { type: 'cancel', reason: 'no va' }))).toBe('working');
        expect(refusal(() => run({ type: 'cancel', reason: 'no va' }, { type: 'cancel', reason: 'no va' }))).toBe('over');
        // Si la cancelaron mientras alguien la hacía sin señal, el trabajo está hecho y se registra
        expect(run({ type: 'cancel', reason: 'no va' }, { type: 'start' }).status).toBe('started');
    });

    test('una orden terminada no cambia más', () => {
        const closed = run({ type: 'start' }, done(0), done(1), done(2, 3.4), done(1000), { type: 'finish' });
        for (const action of [{ type: 'start' }, done(0), { type: 'cancel', reason: 'no va' }] as Action[]) {
            expect(refusal(() => act(closed, action, ''))).toBe('over');
        }
    });
});
