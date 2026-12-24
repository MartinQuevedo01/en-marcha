import { type DragEvent, useState } from 'react';
import type { Person, Plant, PlantOrder } from '../../shared/views.ts';
import { addDays, dateOf, isWeekend } from '../format.ts';
import { useWords } from '../language.tsx';
import { isDone, isLeftOver, isPending, loadOf, obstacle, ordersOn, unitsOf, WORKDAY } from '../plant.ts';
import { useCommand, usePlant } from '../queries.ts';
import { OrderLink } from './OrderLink.tsx';
import { Problem, Waiting } from './parts.tsx';

/** La semana como un tablero de tarjetas T: una fila por persona y una columna por día. */
export function WeekPage() {
    const { t, f } = useWords();
    const { data: plant, error } = usePlant(7);
    const [shift, setShift] = useState(0);
    const [dragged, setDragged] = useState<PlantOrder | null>(null);
    const place = useCommand(), propose = useCommand<{ placed: number }>();
    if (!plant) return <Waiting error={error} />;

    const first = addDays(plant.today, shift * 7);
    const dates = Array.from({ length: 7 }, (_, i) => addDays(first, i));
    const loose = plant.orders.filter(o => isPending(o) && !o.plannedFor);
    const drop = (slot: { person: number; date: string } | null) => {
        if (dragged) place.mutate({ method: 'PUT', path: `/orders/${dragged.id}/slot`, body: slot });
        setDragged(null);
    };
    const card = (order: PlantOrder) => <Card key={order.id} plant={plant} order={order} drag={setDragged} />;

    return (
        <>
            <header className="page-head">
                <h1>{t.weekOf(f.days(first, addDays(first, 6)))}</h1>
                <div className="week-moves">
                    <button type="button" disabled={shift === 0} onClick={() => setShift(shift - 1)}>{t.previousWeek}</button>
                    <button type="button" onClick={() => setShift(shift + 1)}>{t.nextWeek}</button>
                </div>
            </header>
            <Problem error={place.error ?? propose.error} />
            <div className="week">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: arrastrar es un atajo, lo mismo se hace desde la orden */}
                <section className="loose" onDragOver={event => dragged?.plannedFor && event.preventDefault()} onDrop={() => drop(null)}>
                    <h2>{t.loose(loose.length)}</h2>
                    <button type="button" className="primary" disabled={propose.isPending || !loose.length}
                        onClick={() => propose.mutate({ method: 'POST', path: '/week' })}>{t.scheduleAll}</button>
                    <p role="status">{propose.data ? t.placed(propose.data.placed, loose.length) : t.scheduleAllHelp}</p>
                    <div className="cards">{loose.map(card)}</div>
                </section>
                <div className="week-scroll">
                    <table>
                        <thead>
                            <tr>
                                <td />
                                {dates.map(date => (
                                    <th key={date} scope="col" className={date === plant.today ? 'today' : isWeekend(date) ? 'rest' : ''}>
                                        {date === plant.today ? t.today : f.weekday(date)} <small>{Number(date.slice(8))}</small>
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {plant.people.filter(p => p.trade).map(person => (
                                <tr key={person.id}>
                                    <th scope="row">{person.name}<small>{t.trade[person.trade!]}</small></th>
                                    {dates.map(date => (
                                        <Slot key={date} plant={plant} person={person} date={date} dragged={dragged} drop={drop}>
                                            {ordersOn(plant, person.id, date).map(card)}
                                        </Slot>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </>
    );
}

function Slot({ plant, person, date, dragged, drop, children }: {
    plant: Plant; person: Person; date: string; dragged: PlantOrder | null;
    drop: (slot: { person: number; date: string }) => void; children: React.ReactNode[];
}) {
    const { t, f } = useWords();
    const load = loadOf(plant, person.id, date);
    const problem = dragged && obstacle(plant, dragged, person, date);
    const isForbidden = problem === 'wrong_trade' || problem === 'past';
    const over = (event: DragEvent) => { if (dragged && !isForbidden) event.preventDefault(); };
    const className = [date === plant.today && 'today', isWeekend(date) && 'rest', dragged && (isForbidden ? 'forbidden' : problem ? 'doubtful' : 'welcome')].filter(Boolean).join(' ');
    return (
        <td className={className} onDragOver={over} onDrop={() => drop({ person: person.id, date })}>
            <div className="cards">{children}</div>
            {dragged && problem && !isForbidden ? <p className="warning">{t.obstacle[problem]}</p> : load > 0 && (
                <p className={load > WORKDAY ? 'load over' : 'load'} title={t.loadOf(f.minutes(load), f.minutes(WORKDAY))}>
                    <span style={{ width: `${Math.min(load / WORKDAY, 1) * 100}%` }} />{f.minutes(load)}
                </p>
            )}
        </td>
    );
}

function Card({ plant, order, drag }: { plant: Plant; order: PlantOrder; drag: (order: PlantOrder | null) => void }) {
    const { t, f } = useWords();
    const unit = unitsOf(plant).find(u => u.tag === order.tag)!;
    const isWaiting = unit.life.at(-1)![3] === order.id;  // el equipo está parado por esta orden
    const [part] = order.missing;
    const [note, isAlert] = isDone(order) ? [t.status.done] : order.status === 'started' ? [t.status.started]
        : part ? [t.waitsShort(part.arrivesOn && f.day(part.arrivesOn, plant.today)), true]
        : isWaiting ? [t.stoppedShort(f.day(dateOf(unit.since), plant.today)), true]
        : isLeftOver(plant, order) ? [t.leftOver(f.day(order.plannedFor!, plant.today)), true]
        : order.cuts && order.planned ? [t.cutsShort, true]
        : unit.state === 'failed' && order.planned && !order.needsStop && (order.plannedFor ?? plant.today) <= plant.today ? [t.unitIsDown, true]
        : order.dueOn < plant.today ? [t.lateShort(f.day(order.dueOn, plant.today)), true]
        : !order.plannedFor ? [t.dueShort(f.day(order.dueOn, plant.today))] : [];
    const className = `card ${order.failure ? 'repair' : 'planned'} ${order.status}`;
    return (
        // biome-ignore lint/a11y/noStaticElementInteractions: arrastrar es un atajo, lo mismo se hace desde la orden
        <div className={className} draggable={isPending(order)} onDragStart={() => drag(order)} onDragEnd={() => drag(null)}>
            <OrderLink id={order.id}>
                <strong>{order.tag}</strong>
                <span>{order.title}</span>
                <small>{f.minutes(order.minutes)}</small>
                {note && <em className={isAlert ? 'alert' : ''} title={note === t.cutsShort ? t.cutsLong : undefined}>{note}</em>}
            </OrderLink>
        </div>
    );
}
