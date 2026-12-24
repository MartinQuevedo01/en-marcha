import { createContext, use } from 'react';
import type { Person } from '../shared/views.ts';
import type { Send } from './client.ts';
import type { Router } from './router.ts';

/** Lo que cambia según dónde corre una pantalla: contra un servidor de verdad o en la demo. */
export interface Device {
    send: Send;
    me: Person;
    router: Router;
    /** La hora. En la demo la adelanta quien mira. */
    now(): Date;
    /** Dónde guardar lo que todavía no se pudo enviar. */
    storage: Pick<Storage, 'getItem' | 'setItem'>;
    /** Trabajar lleva tiempo: en la demo, hacer una tarea mueve el reloj. */
    worked?(minutes: number): void;
    signOut?(): void;
}

export const DeviceContext = createContext<Device | null>(null);

export function useDevice() {
    const device = use(DeviceContext);
    if (!device) throw new Error('Falta DeviceContext');
    return device;
}
