import { keepPreviousData, QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EquipmentSheet, Indicators, OrderSheet, Plant, Store } from '../shared/views.ts';
import { Rejected, request } from './client.ts';
import { useDevice } from './device.ts';

/** Los datos no vencen solos: el sistema avisa cuando algo cambió. */
export const createQueries = () => new QueryClient({
    defaultOptions: {
        queries: { staleTime: Infinity, networkMode: 'always', retry: (count, error) => !(error instanceof Rejected) && count < 2 },
        mutations: { networkMode: 'always' },
    },
});

function useView<View>(path: string) {
    const { send } = useDevice();
    return useQuery({ queryKey: [path], queryFn: () => request<View>(send, 'GET', path), placeholderData: keepPreviousData });
}

export const usePlant = (days: number) => useView<Plant>(`/plant?days=${days}`);
export const useEquipment = (tag: string) => useView<EquipmentSheet>(`/equipment/${encodeURIComponent(tag)}`);
export const useOrder = (id: number) => useView<OrderSheet>(`/orders/${id}`);
export const useStore = () => useView<Store>('/store');
export const useIndicators = (days: number) => useView<Indicators>(`/indicators?days=${days}`);

export interface Command { method: 'POST' | 'PUT'; path: string; body?: unknown }

/** Pedir un cambio. Cuando termina, bien o mal, se vuelve a mirar todo. */
export function useCommand<Body = unknown>() {
    const { send } = useDevice();
    const queries = useQueryClient();
    return useMutation({
        mutationFn: ({ method, path, body }: Command) => request<Body>(send, method, path, body),
        onSettled: () => queries.invalidateQueries(),
    });
}
