import type { Plant } from '../../shared/views.ts';
import { useWords } from '../language.tsx';
import { freest, isLeftOver, isStopped, overdue, personOf, reasonOf, runningIn, type Unit, unitsOf } from '../plant.ts';
import { useCommand } from '../queries.ts';
import { OrderLink } from './OrderLink.tsx';
import { Tag } from './Tag.tsx';

/** Lo que importa ahora: si a la planta le falta algo, qué equipos están parados y quién se ocupa. */
export function Situation({ plant }: { plant: Plant }) {
    const { t } = useWords();
    const short = plant.areas.flatMap(a => a.duties).filter(d => runningIn(d) < d.needed);
    // Primero los del servicio que está corto, después las otras fallas y al final el mantenimiento
    const weight = (unit: Unit) => Number(unit.duty === short[0]) * 2 + Number(unit.state === 'failed');
    const stopped = unitsOf(plant).filter(isStopped).sort((a, b) => weight(b) - weight(a) || b.since.localeCompare(a.since));
    const late = overdue(plant).length;
    const [worst] = short;
    return (
        <section className="situation">
            <h1>{worst ? t.short(worst.name, runningIn(worst), worst.needed) : stopped.length ? t.covered(stopped.length) : t.allRunning}</h1>
            {short.length > 1 && <p>{t.alsoShort(short.slice(1).map(d => d.name))}</p>}
            {stopped.length > 0 && <ul className="stopped">{stopped.map(unit => <Stopped key={unit.id} plant={plant} unit={unit} />)}</ul>}
            {late > 0 && <p><a href="#/week">{t.overdue(late)}</a></p>}
        </section>
    );
}

function Stopped({ plant, unit }: { plant: Plant; unit: Unit }) {
    const { t, f } = useWords();
    const command = useCommand();
    const order = reasonOf(plant, unit);
    if (!order) return null;
    const person = personOf(plant, order), helper = freest(plant, order), [part] = order.missing;
    const what = order.status === 'started' ? t.workingOnIt(person?.name ?? '', f.moment(order.startedAt!, plant.today))
        : order.status === 'paused' ? t.pausedOrder(order.note)
        : part ? `${t.waitsFor(part.name, part.arrivesOn && f.day(part.arrivesOn, plant.today))}${person ? ` ${t.thenRepairs(person.name, f.day(order.plannedFor!, plant.today))}` : ''}`
        : person && isLeftOver(plant, order) ? t.notStarted(person.name, f.day(order.plannedFor!, plant.today))
        : person ? t.repairs(person.name, f.day(order.plannedFor!, plant.today))
        : t.nobody;
    return (
        <li className={person || part ? '' : 'alone'}>
            <Tag tag={unit.tag} state={unit.state} title={unit.name} />
            <div>
                <OrderLink id={order.id}>{order.title}</OrderLink>
                <p>{unit.state === 'failed' && t.stoppedSince(f.moment(unit.since, plant.today))} {what}</p>
            </div>
            {!person && !part && helper && (
                <button type="button" className="primary" disabled={command.isPending}
                    onClick={() => command.mutate({ method: 'PUT', path: `/orders/${order.id}/slot`, body: { person: helper.id, date: plant.today } })}>
                    {t.giveToday(helper.name)}
                </button>
            )}
        </li>
    );
}
