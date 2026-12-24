import { type FormEvent, useEffect, useRef, useState } from 'react';
import { isOut, type Task } from '../../shared/order.ts';
import type { OrderSheet, Plant } from '../../shared/views.ts';
import { useDevice } from '../device.ts';
import { useWords } from '../language.tsx';
import { freest, isPending, obstacle } from '../plant.ts';
import { useCommand, useOrder, usePlant } from '../queries.ts';
import { withOrder } from '../router.ts';
import { Problem, Waiting } from './parts.tsx';
import { Tag } from './Tag.tsx';

/** Una orden completa, al costado de la pantalla que se estaba mirando. */
export function OrderPanel({ id }: { id: number }) {
    const { t, f } = useWords();
    const { router } = useDevice();
    const { data: order, error } = useOrder(id);
    const { data: plant } = usePlant(7);
    const panel = useRef<HTMLElement>(null);
    const close = () => router.go(withOrder(router.path(), null));
    // biome-ignore lint/correctness/useExhaustiveDependencies: al pasar de una orden a otra, el foco va a la nueva
    useEffect(() => panel.current?.focus(), [id]);

    return (
        <aside ref={panel} className="order-panel" tabIndex={-1} aria-label={t.order(id)} onKeyDown={event => event.key === 'Escape' && close()}>
            <button type="button" className="close" onClick={close}>{t.close}</button>
            {!order || !plant ? <Waiting error={error} /> : (
                <>
                    <header>
                        <Tag tag={order.tag} />
                        <h2>{order.title}</h2>
                        <p>{t.orderKind(order.planned, order.failure)} {t.dueOn(f.day(order.dueOn, plant.today))} {t.takes(f.minutes(order.minutes))}</p>
                        {order.note && <blockquote>{order.note}</blockquote>}
                    </header>
                    {isPending(order) ? <Slot key={`${order.id} ${order.plannedFor} ${order.personId}`} order={order} plant={plant} /> : (
                        <p className={`status ${order.status}`}>{t.status[order.status]}{order.personId ? `, ${plant.people.find(p => p.id === order.personId)?.name}` : ''}</p>
                    )}
                    <section>
                        <h3>{t.tasks}</h3>
                        <ol className="tasks">{order.tasks.map(task => <TaskLine key={task.position} task={task} />)}</ol>
                    </section>
                    {order.parts.length > 0 && (
                        <section>
                            <h3>{t.parts}</h3>
                            <ul className="needs">
                                {order.parts.map(part => {
                                    const short = order.missing.find(m => m.part === part.id);
                                    return (
                                        <li key={part.id}>
                                            <span>{part.name}: {f.number(part.quantity)} {part.unit}</span>
                                            {order.status !== 'done' && (short
                                                ? <em className="alert">{t.shortOf(f.number(short.missing), short.arrivesOn && f.day(short.arrivesOn, plant.today))}</em>
                                                : <em>{t.inStock(f.number(part.stock))}</em>)}
                                        </li>
                                    );
                                })}
                            </ul>
                        </section>
                    )}
                    <section>
                        <h3>{t.whatHappened}</h3>
                        <ol className="events">
                            {order.events.filter(e => e.action.type !== 'task').map(event => (
                                <li key={event.id}>
                                    <time dateTime={event.at}>{f.moment(event.at, plant.today)}</time> {t.event[event.action.type as 'start'](event.person)}
                                    {'reason' in event.action && `: ${event.action.reason}`}
                                    {Date.parse(event.receivedAt) - Date.parse(event.at) > 60_000 && <small>{t.arrivedLater(f.clock(event.receivedAt))}</small>}
                                </li>
                            ))}
                            {order.events.length === 0 && <li>{t.createdOn(f.moment(order.createdAt, plant.today))}</li>}
                        </ol>
                    </section>
                    {isPending(order) && <Cancel order={order} />}
                </>
            )}
        </aside>
    );
}

function TaskLine({ task }: { task: Task }) {
    const { f, t } = useWords();
    return (
        <li className={`${task.kind} ${task.done ? 'done' : ''}`}>
            {task.text}
            {task.unit && (
                <span className={isOut(task) ? 'alert' : ''}>
                    {task.value !== null ? `${f.measure(task.value)} ${task.unit} (${t.limits(task, f.measure)})` : `${t.limits(task, f.measure)} ${task.unit}`}
                </span>
            )}
        </li>
    );
}

function Slot({ order, plant }: { order: OrderSheet; plant: Plant }) {
    const { t, f } = useWords();
    const command = useCommand();
    const crew = plant.people.filter(p => p.trade === order.trade);
    const [person, setPerson] = useState(order.personId ?? freest(plant, order)?.id ?? 0);
    const [date, setDate] = useState(order.plannedFor ?? plant.today);
    const chosen = crew.find(p => p.id === person);
    const problem = chosen && date ? obstacle(plant, order, chosen, date) : null;
    const send = (body: { person: number; date: string } | null) => command.mutate({ method: 'PUT', path: `/orders/${order.id}/slot`, body });
    const save = (event: FormEvent) => { event.preventDefault(); send({ person, date }); };
    return (
        <form className="slot" onSubmit={save}>
            <p>{order.plannedFor ? t.plannedWith(crew.find(p => p.id === order.personId)?.name ?? '', f.day(order.plannedFor, plant.today)) : t.unplanned}</p>
            <label>{t.who}
                <select value={person} onChange={event => setPerson(Number(event.target.value))}>
                    {crew.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
            </label>
            <label>{t.when}
                <input type="date" required min={plant.today} value={date} onChange={event => setDate(event.target.value)} />
            </label>
            {problem && <p className="warning">{t.obstacle[problem]}</p>}
            {order.cuts && order.planned && <p className="warning">{t.cutsLong}</p>}
            <Problem error={command.error} />
            <div className="actions">
                <button type="submit" className="primary" disabled={command.isPending}>{order.plannedFor ? t.move : t.schedule}</button>
                {order.plannedFor && <button type="button" onClick={() => send(null)}>{t.unschedule}</button>}
            </div>
        </form>
    );
}

function Cancel({ order }: { order: OrderSheet }) {
    const { t } = useWords();
    const { now } = useDevice();
    const command = useCommand();
    const [reason, setReason] = useState('');
    function send(event: FormEvent) {
        event.preventDefault();
        command.mutate({ method: 'POST', path: `/orders/${order.id}/actions`, body: { id: crypto.randomUUID(), at: now().toISOString(), action: { type: 'cancel', reason } } });
    }
    return (
        <details className="cancel">
            <summary>{t.cancelOrder}</summary>
            <form onSubmit={send}>
                <label>{t.why}<input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
                <Problem error={command.error} />
                <button type="submit" disabled={command.isPending}>{t.cancelOrder}</button>
            </form>
        </details>
    );
}
