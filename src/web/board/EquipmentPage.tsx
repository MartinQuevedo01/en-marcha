import { type FormEvent, useState } from 'react';
import type { EquipmentSheet, Plant, PlanProgress } from '../../shared/views.ts';
import { useDevice } from '../device.ts';
import { dateOf } from '../format.ts';
import { useWords } from '../language.tsx';
import { useCommand, useEquipment, usePlant } from '../queries.ts';
import { OrderLink } from './OrderLink.tsx';
import { Problem, Waiting } from './parts.tsx';
import { Strips } from './Strips.tsx';
import { Tag } from './Tag.tsx';

/** La hoja de vida de un equipo: cómo anduvo, qué le toca y todo lo que se le hizo. */
export function EquipmentPage({ tag }: { tag: string }) {
    const { t, f } = useWords();
    const { data: unit, error } = useEquipment(tag);
    const { data: plant } = usePlant(365);
    if (!unit || !plant || unit.tag !== tag) return <Waiting error={error} />;
    const { failures, running, failed, serviced, hours } = unit.stats;
    return (
        <>
            <header className="unit-head">
                <Tag tag={unit.tag} state={unit.state} isLink={false} />
                <div>
                    <h1>{unit.name}</h1>
                    <p>{t.stateNow[unit.state]} {t.since(f.moment(unit.since, plant.today))}. {t.serves(unit.duty)}</p>
                </div>
                <Switch unit={unit} />
            </header>
            <Strips plant={plant} only={tag} />
            <dl className="figures">
                <div><dt>{t.mtbf}</dt><dd>{failures ? `${f.number(running / failures)} h` : t.noFailures}</dd><p>{t.mtbfFrom(f.number(running), failures)}</p></div>
                <div><dt>{t.mttr}</dt><dd>{failures ? f.span(failed / failures) : t.noFailures}</dd><p>{t.mttrFrom(f.span(failed))}</p></div>
                <div><dt>{t.availability}</dt><dd>{f.percent(1 - (failed + serviced) / hours)}</dd><p>{t.availabilityFrom(f.span(failed + serviced))}</p></div>
            </dl>
            <section>
                <h2>{t.whatIsNext}</h2>
                <ul className="plans">{unit.plans.map(plan => <PlanLine key={plan.id} plan={plan} today={plant.today} />)}</ul>
            </section>
            <Report unit={unit} plant={plant} />
            <section>
                <h2>{t.history}</h2>
                <table className="history">
                    <thead><tr><th>{t.when}</th><th>{t.what}</th><th>{t.who}</th><th className="number">{t.stopped}</th></tr></thead>
                    <tbody>
                        {unit.history.map(item => (
                            <tr key={item.id} className={item.failure ? 'repair' : ''}>
                                <td>{f.day(dateOf(item.finishedAt ?? item.createdAt), plant.today)}</td>
                                <td><OrderLink id={item.id}>{item.title}</OrderLink>{item.status !== 'done' && <em>{t.status[item.status]}</em>}{item.note && <small>{item.note}</small>}</td>
                                <td>{item.person}</td>
                                <td className="number">{item.stopped > 0 && f.span(item.stopped)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </section>
        </>
    );
}

function PlanLine({ plan, today }: { plan: PlanProgress; today: string }) {
    const { t, f } = useWords();
    const byHours = plan.everyHours !== null && (plan.everyDays === null || plan.hoursRun / plan.everyHours > plan.daysRun / plan.everyDays);
    const [spent, total] = byHours ? [plan.hoursRun, plan.everyHours!] : [plan.daysRun, plan.everyDays!];
    const share = spent / total;
    return (
        <li>
            <span>{plan.title}</span>
            <div className={share >= 1 ? 'progress over' : 'progress'} role="img" aria-label={f.percent(share, 0)}><span style={{ width: `${Math.min(share, 1) * 100}%` }} /></div>
            <span>{byHours ? t.hoursOf(f.number(spent), f.number(total)) : t.daysOf(f.number(Math.floor(spent)), f.number(total))}</span>
            <span className={plan.dueOn < today ? 'alert' : ''}>{t.dueAbout(f.day(plan.dueOn, today), plan.dueOn < today)}</span>
        </li>
    );
}

/** Arrancarlo o dejarlo descansar, si está sano. */
function Switch({ unit }: { unit: EquipmentSheet }) {
    const { t } = useWords();
    const { me } = useDevice();
    const command = useCommand();
    if (me.role !== 'chief' || (unit.state !== 'running' && unit.state !== 'standby')) return null;
    const state = unit.state === 'running' ? 'standby' : 'running';
    return (
        <>
            <Problem error={command.error} />
            <button type="button" disabled={command.isPending} onClick={() => command.mutate({ method: 'POST', path: `/equipment/${unit.tag}/state`, body: { state } })}>
                {t.switchTo[state]}
            </button>
        </>
    );
}

function Report({ unit, plant }: { unit: EquipmentSheet; plant: Plant }) {
    const { t } = useWords();
    const { now } = useDevice();
    const command = useCommand();
    const options = plant.repairs.filter(r => r.kind === unit.kind);
    const [repair, setRepair] = useState(options[0]?.id ?? 0);
    const [note, setNote] = useState('');
    if (unit.state === 'failed') return null;
    function send(event: FormEvent) {
        event.preventDefault();
        command.mutate({ method: 'POST', path: `/equipment/${unit.tag}/failures`, body: { id: crypto.randomUUID(), at: now().toISOString(), repair, note } });
    }
    return (
        <details className="report">
            <summary>{t.reportFailure}</summary>
            <form onSubmit={send}>
                <label>{t.whatHappensToIt}
                    <select value={repair} onChange={event => setRepair(Number(event.target.value))}>
                        {options.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
                    </select>
                </label>
                <label>{t.noteOptional}<input maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
                <Problem error={command.error} />
                <button type="submit" className="danger" disabled={command.isPending}>{t.stopAndReport(unit.tag)}</button>
            </form>
        </details>
    );
}
