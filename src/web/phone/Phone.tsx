import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import type { Action, Order } from '../../shared/order.ts';
import type { Plant, PlantOrder } from '../../shared/views.ts';
import { Waiting } from '../board/parts.tsx';
import { Unreachable } from '../client.ts';
import { useDevice } from '../device.ts';
import { useWords } from '../language.tsx';
import { isPending } from '../plant.ts';
import { usePlant } from '../queries.ts';
import { useRoute } from '../router.ts';
import { OrderScreen } from './OrderScreen.tsx';
import { Outbox, pendingReports, type Report, withPending } from './outbox.ts';
import { ReportScreen } from './ReportScreen.tsx';

const RETRY = 5000;
/** Dónde queda guardada la planta en el celular. */
export const PLANT = 'plant';

/** Lo que lleva en el bolsillo quien hace el trabajo. Anda igual cuando no hay señal. */
export function Phone() {
    const { t, f } = useWords();
    const { send, storage, me, router, now, signOut } = useDevice();
    const queries = useQueryClient();
    const { data: latest, error, failureReason } = usePlant(7);
    // Lo último que se supo de la planta queda en el celular, para poder abrirlo donde no hay señal
    const [saved] = useState<Plant | null>(() => JSON.parse(storage.getItem(PLANT) ?? 'null'));
    useEffect(() => { if (latest) storage.setItem(PLANT, JSON.stringify(latest)); }, [latest, storage]);
    const plant = latest ?? saved;
    const { page, detail } = useRoute(router);
    const [outbox] = useState(() => new Outbox({
        send, storage, key: `pending ${me.id}`,
        accepted: order => {
            queries.setQueriesData<Plant>({ queryKey: ['/plant?days=7'] }, old => old && { ...old, orders: merge(old.orders, order) });
            void queries.invalidateQueries();
        },
    }));
    const { items, refusals, isOnline } = useSyncExternalStore(outbox.subscribe, outbox.read);
    const hasSignal = isOnline && !(failureReason instanceof Unreachable);

    useEffect(() => {
        const flush = () => void outbox.flush();
        flush();
        const timer = setInterval(flush, RETRY);
        const look = () => void queries.invalidateQueries();
        addEventListener('online', flush);
        addEventListener('online', look);
        addEventListener('offline', look);
        return () => {
            clearInterval(timer);
            removeEventListener('online', flush);
            removeEventListener('online', look);
            removeEventListener('offline', look);
        };
    }, [outbox, queries]);

    if (!plant) return <div className="phone"><Waiting error={error} /></div>;
    const mine = withPending(plant, items).filter(o => o.personId === me.id && o.status !== 'cancelled');
    const stamp = () => ({ id: crypto.randomUUID(), at: now().toISOString() });
    const report = (what: Omit<Report, 'id' | 'at'>) => { outbox.add({ ...stamp(), ...what }); router.go(''); };

    let screen: ReactNode;
    const open = page === 'order' && mine.find(o => o.id === Number(detail));
    if (open) {
        const record = (action: Action) => outbox.add({ ...stamp(), order: open.id, tag: open.tag, action });
        screen = <OrderScreen key={open.id} plant={plant} order={open} record={record} />;
    } else if (page === 'report') {
        screen = <ReportScreen plant={plant} send={report} />;
    } else {
        const today = mine.filter(o => o.status === 'started' || (o.plannedFor !== null && o.plannedFor <= plant.today));
        const later = mine.filter(o => isPending(o) && o.plannedFor !== null && o.plannedFor > plant.today).slice(0, 6);
        const left = today.filter(o => o.status !== 'done').length;
        screen = (
            <>
                <h1>{left ? t.todayLeft(left) : today.length ? t.todayDone : t.todayNothing}</h1>
                <ul className="jobs">{today.map(order => <Job key={order.id} order={order} />)}</ul>
                {pendingReports(items).map(item => <p key={item.id} className="job report">{t.reported(item.tag, item.title)}</p>)}
                {later.length > 0 && <><h2>{t.later}</h2><ul className="jobs later">{later.map(order => <Job key={order.id} order={order} when={f.day(order.plannedFor!, plant.today)} />)}</ul></>}
                <button type="button" className="wide" onClick={() => router.go('report')}>{t.reportFailure}</button>
            </>
        );
    }

    return (
        <div className="phone">
            <header>
                <span>{me.name}{signOut && <button type="button" onClick={signOut}>{t.signOut}</button>}</span>
                <span className={hasSignal ? '' : 'offline'} role="status">{items.length ? t.toSend(items.length, hasSignal) : hasSignal ? f.clock(now()) : t.noSignal}</span>
            </header>
            {refusals.map(refusal => (
                <div key={refusal.id} className="refused" role="alert">
                    <p>{t.refused(refusal.tag)} {t.refusal(refusal.code)}</p>
                    <button type="button" onClick={() => outbox.dismiss(refusal.id)}>{t.understood}</button>
                </div>
            ))}
            <main>{screen}</main>
        </div>
    );
}

const merge = (orders: PlantOrder[], order: Order) =>
    orders.some(o => o.id === order.id) ? orders.map(o => (o.id === order.id ? { ...o, ...order } : o)) : orders;

function Job({ order, when }: { order: PlantOrder; when?: string }) {
    const { t, f } = useWords();
    const { router } = useDevice();
    const [part] = order.missing;
    return (
        <li>
            <button type="button" className={`job ${order.failure ? 'repair' : 'planned'} ${order.status}`} onClick={() => router.go(`order/${order.id}`)}>
                <strong>{order.tag}</strong>
                <span>{order.title}</span>
                <small>{order.status === 'done' ? t.status.done : order.status === 'started' ? t.status.started
                    : part ? t.waitsShort(null) : when ?? f.minutes(order.minutes)}</small>
            </button>
        </li>
    );
}
