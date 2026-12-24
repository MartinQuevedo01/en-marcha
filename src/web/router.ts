import { useSyncExternalStore } from 'react';

/** `week?order=12` se parte en la pantalla, su detalle y la orden abierta al costado. */
export interface Route { page: string; detail: string; order: number | null }

export interface Router {
    path(): string;
    go(path: string): void;
    subscribe(tell: () => void): () => void;
}

/** La dirección va en la barra del navegador, así que cada pantalla tiene su enlace y anda el botón de volver. */
export const inAddressBar: Router = {
    path: () => location.hash.slice(2),
    go: path => { location.hash = `/${path}`; },
    subscribe(tell) {
        addEventListener('hashchange', tell);
        return () => removeEventListener('hashchange', tell);
    },
};

/** Para el celular de la demo, que comparte la página con el tablero. */
export function inMemory(): Router {
    const listeners = new Set<() => void>();
    let path = '';
    return {
        path: () => path,
        go: next => { path = next; for (const tell of listeners) tell(); },
        subscribe(tell) {
            listeners.add(tell);
            return () => listeners.delete(tell);
        },
    };
}

/** La misma pantalla con una orden abierta al costado, o sin ninguna. */
export const withOrder = (path: string, order: number | null) => `${path.split('?')[0]}${order ? `?order=${order}` : ''}`;

export function useRoute(router: Router): Route {
    const [place = '', search] = useSyncExternalStore(router.subscribe, router.path).split('?');
    const [page = '', detail = ''] = place.split('/').map(decodeURIComponent);
    const order = Number(new URLSearchParams(search).get('order'));
    return { page, detail, order: order || null };
}
