import { type FormEvent, useId, useState } from 'react';
import { type Action, isOut, type Task } from '../../shared/order.ts';
import type { Plant, PlantOrder } from '../../shared/views.ts';
import { useDevice } from '../device.ts';
import { useWords } from '../language.tsx';
import { isStopped, unitsOf } from '../plant.ts';

interface Props { plant: Plant; order: PlantOrder; record: (action: Action) => void }

export function OrderScreen({ plant, order, record }: Props) {
    const { t, f } = useWords();
    const { router, worked } = useDevice();
    const unit = unitsOf(plant).find(u => u.tag === order.tag);
    const next = order.tasks.find(task => !task.done);
    const isLocked = order.tasks.some(task => task.kind === 'lock' && task.done);

    function complete(task: Task, value?: number) {
        worked?.(order.minutes / order.tasks.length);  // primero pasa el tiempo y después se anota
        record({ type: 'task', position: task.position, done: true, value });
    }

    return (
        <article className="job-screen">
            <button type="button" className="back" onClick={() => router.go('')}>{t.back}</button>
            <header>
                <strong className="tag">{order.tag}</strong>
                <h1>{order.title}</h1>
                <p>{order.equipment}. {order.status === 'open' ? t.takes(f.minutes(order.minutes)) : ''}</p>
                {order.note && <blockquote>{order.note}</blockquote>}
            </header>

            {order.status === 'done' ? <Finished plant={plant} order={order} /> : order.status !== 'started' ? (
                <>
                    {order.missing.map(part => <p key={part.part} className="warning">{t.shortOfPart(part.name, part.arrivesOn && f.day(part.arrivesOn, plant.today))}</p>)}
                    {order.needsStop && unit && !isStopped(unit) && <p>{t.willStop}</p>}
                    {order.parts.length > 0 && <p>{t.bring(order.parts.map(p => `${p.name.toLowerCase()} (${f.number(p.quantity)}${p.unit && ` ${p.unit}`})`))}</p>}
                    <button type="button" className="wide primary" onClick={() => record({ type: 'start' })}>{order.status === 'paused' ? t.goOn : t.start}</button>
                </>
            ) : (
                <>
                    {isLocked && <p className="lockout">{t.lockedBy}</p>}
                    <ol className="checklist">
                        {order.tasks.map(task => (
                            <TaskItem key={task.position} task={task} isNext={task === next}
                                complete={value => complete(task, value)} undo={() => record({ type: 'task', position: task.position, done: false })} />
                        ))}
                    </ol>
                    {next ? <Pause pause={reason => record({ type: 'pause', reason })} /> : <Closing order={order} record={record} />}
                </>
            )}
        </article>
    );
}

function TaskItem({ task, isNext, complete, undo }: { task: Task; isNext: boolean; complete: (value?: number) => void; undo: () => void }) {
    const { t, f } = useWords();
    const id = useId();
    const [text, setText] = useState('');
    const value = Number(text.replace(',', '.')), isNumber = text.trim() !== '' && Number.isFinite(value);
    const className = `${task.kind} ${task.done ? 'done' : isNext ? 'next' : ''}`;
    if (task.done) {
        return (
            <li className={className}>
                <button type="button" onClick={undo} disabled={task.kind === 'lock'} aria-label={t.undo(task.text)}>
                    <span>{task.text}</span>
                    {task.value !== null && <em className={isOut(task) ? 'alert' : ''}>{f.measure(task.value)} {task.unit}{isOut(task) && `, ${t.outOfRange}`}</em>}
                </button>
            </li>
        );
    }
    if (!task.unit || !isNext) {
        return <li className={className}><button type="button" disabled={!isNext} onClick={() => complete()}><span>{task.text}</span></button></li>;
    }
    const send = (event: FormEvent) => { event.preventDefault(); if (isNumber) complete(value); };
    return (
        <li className={className}>
            <form onSubmit={send}>
                <label htmlFor={id}>
                    <strong>{task.text}</strong>
                    <small>{t.expected(t.limits(task, f.measure), task.unit)}</small>
                </label>
                <input id={id} inputMode="decimal" autoComplete="off" value={text} onChange={event => setText(event.target.value)} />
                <span>{task.unit}</span>
                <button type="submit" disabled={!isNumber}>{t.note}</button>
                {isNumber && isOut({ ...task, value }) && <p className="warning">{t.willFollowUp}</p>}
            </form>
        </li>
    );
}

function Pause({ pause }: { pause: (reason: string) => void }) {
    const { t } = useWords();
    const [isOpen, setOpen] = useState(false);
    if (!isOpen) return <button type="button" className="wide" onClick={() => setOpen(true)}>{t.pause}</button>;
    return (
        <fieldset className="reasons">
            <legend>{t.whyPause}</legend>
            {t.pauseReasons.map(reason => <button key={reason} type="button" className="wide" onClick={() => pause(reason)}>{reason}</button>)}
        </fieldset>
    );
}

function Closing({ order, record }: { order: PlantOrder; record: (action: Action) => void }) {
    const { t, f } = useWords();
    const [used, setUsed] = useState(() => new Map(order.parts.map(p => [p.id, p.quantity])));
    const [note, setNote] = useState('');
    const change = (id: number, by: number) => setUsed(new Map(used).set(id, Math.max((used.get(id) ?? 0) + by, 0)));
    return (
        <section className="closing">
            {order.parts.length > 0 && <h2>{t.whatDidYouUse}</h2>}
            <ul>
                {order.parts.map(part => (
                    <li key={part.id}>
                        <span>{part.name}</span>
                        <button type="button" aria-label={t.less(part.name)} onClick={() => change(part.id, -1)}>−</button>
                        <output>{f.number(used.get(part.id)!)} {part.unit}</output>
                        <button type="button" aria-label={t.more(part.name)} onClick={() => change(part.id, 1)}>+</button>
                    </li>
                ))}
            </ul>
            <label>{t.noteOptional}<textarea rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
            <button type="button" className="wide primary" onClick={() => record({ type: 'finish', note: note.trim() || undefined, used: [...used].map(([part, quantity]) => ({ part, quantity })) })}>
                {t.finish}
            </button>
        </section>
    );
}

function Finished({ plant, order }: { plant: Plant; order: PlantOrder }) {
    const { t, f } = useWords();
    const { router } = useDevice();
    const unit = unitsOf(plant).find(u => u.tag === order.tag);
    const hours = (Date.parse(order.finishedAt!) - Date.parse(order.startedAt!)) / 3_600_000;
    return (
        <section className="finished">
            <p><strong>{t.finishedIn(f.span(hours))}</strong></p>
            {order.needsStop && unit && !isStopped(unit) && <p>{t.nowIs(order.tag, unit.state)}</p>}
            {order.tasks.filter(isOut).map(task => <p key={task.position} className="warning">{t.followUp(task.text)}</p>)}
            <button type="button" className="wide" onClick={() => router.go('')}>{t.backToToday}</button>
        </section>
    );
}
