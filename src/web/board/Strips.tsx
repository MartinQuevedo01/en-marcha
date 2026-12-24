import { type MouseEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react';
import type { Equipment, Plant, PlantOrder, Stretch } from '../../shared/views.ts';
import { useDevice } from '../device.ts';
import { addDays, dateOf, isWeekend, startOf, weekday } from '../format.ts';
import { useWords } from '../language.tsx';
import { isPending, runningIn, unitsOf } from '../plant.ts';
import { withOrder } from '../router.ts';
import { Tag } from './Tag.tsx';

const HEIGHT = 30, BASE = 15;       // sobre la línea, el equipo anda; debajo, está parado
const AHEAD = 14;                   // días de trabajo por delante
const HINT = 140;                   // la mitad del ancho de un cartel: así no se sale por los costados
const THINNEST = 3;                 // una parada de una hora se tiene que ver aunque el dibujo abarque un año

interface Scale {
    width: number;
    today: string;
    /** Dónde termina lo que ya pasó. */
    now: number;
    day: number;
    past(time: number): number;
    ahead(date: string): number;
    ticks: { x: number; date: string }[];
}

function createScale(plant: Plant, width: number): Scale {
    const day = Math.max(Math.min(18, (width * 0.3) / AHEAD), 0), now = width - day * AHEAD;
    const from = Date.parse(plant.since) / 1000, to = Date.parse(plant.now) / 1000;
    const past = (time: number) => ((time - from) / (to - from)) * now;
    const days = Math.round((to - from) / 86_400), first = dateOf(plant.since);
    const ticks = Array.from({ length: days }, (_, i) => addDays(first, i))
        .filter(date => (days > 45 ? date.endsWith('-01') : weekday(date) === 1))
        .map(date => ({ date, x: past(startOf(date)) }));
    return { width, today: plant.today, now, day, past, ahead: date => now + ((startOf(date) - startOf(plant.today)) / 86_400) * day, ticks };
}

interface Hint { x: number; y: number; text: string; detail: string }

/** Cada equipo escribe su vida en una tira, como un tacógrafo: arriba anduvo, abajo estuvo parado. */
export function Strips({ plant, only }: { plant: Plant; only?: string }) {
    const { t } = useWords();
    const axis = useRef<HTMLDivElement>(null);
    const frame = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    const [hint, setHint] = useState<Hint | null>(null);
    useLayoutEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
        observer.observe(axis.current!);
        return () => observer.disconnect();
    }, []);
    const scale = createScale(plant, width);
    const show = (event: PointerEvent, found: Omit<Hint, 'x' | 'y'> | null) => {
        const box = frame.current!.getBoundingClientRect();
        const x = Math.max(HINT, Math.min(event.clientX - box.left, box.width - HINT));
        setHint(found && { ...found, x, y: event.clientY - box.top });
    };

    const row = (unit: Equipment) => (
        <div key={unit.id} className="strip-row">
            {!only && <Tag tag={unit.tag} state={unit.state} title={unit.name} />}
            {width > 0 && <Strip unit={unit} scale={scale} show={show} orders={plant.orders.filter(o => o.tag === unit.tag && isPending(o))} />}
        </div>
    );

    return (
        <div className={only ? 'strips single' : 'strips'} ref={frame} onPointerLeave={() => setHint(null)}>
            <div className="strip-axis" ref={axis}>
                {width > 0 && <Axis scale={scale} />}
            </div>
            {only ? unitsOf(plant).filter(unit => unit.tag === only).map(unit => row(unit)) : plant.areas.map(area => (
                <section key={area.id} aria-label={area.name}>
                    <h3>{area.name}</h3>
                    {area.duties.map(duty => {
                        const running = runningIn(duty);
                        return (
                            <div key={duty.id} className="duty">
                                <div className="duty-name">
                                    <span>{duty.name}</span>
                                    {duty.equipment.length > 1 || running < duty.needed ? (
                                        <small className={running < duty.needed ? 'short' : ''}>{t.runningOf(running, duty.needed)}</small>
                                    ) : null}
                                </div>
                                <div>
                                    {duty.equipment.map(unit => row(unit))}
                                </div>
                            </div>
                        );
                    })}
                </section>
            ))}
            {hint && (
                <div className="hint" style={{ left: hint.x, top: hint.y }}>
                    <strong>{hint.text}</strong>
                    <span>{hint.detail}</span>
                </div>
            )}
            <p className="legend">
                {(['running', 'standby', 'failed', 'serviced', 'planned', 'due'] as const).map(kind => (
                    <span key={kind}><Sample kind={kind} />{t.legend[kind]}</span>
                ))}
            </p>
        </div>
    );
}

function Axis({ scale }: { scale: Scale }) {
    const { f, t } = useWords();
    const byMonth = scale.ticks.length > 0 && scale.ticks.every(tick => tick.date.endsWith('-01'));
    return (
        <>
            {scale.ticks.filter(tick => tick.x < scale.now - 24).map(({ x, date }) => (
                <span key={date} style={{ left: x }}>{byMonth ? f.month(date) : f.day(date, '')}</span>
            ))}
            <span className="axis-now" style={{ left: scale.now }}>{t.today}</span>
            {scale.day > 11 && Array.from({ length: AHEAD }, (_, i) => addDays(scale.today, i)).slice(Math.ceil(40 / scale.day)).map(date => (
                <span key={date} className={isWeekend(date) ? 'axis-day rest' : 'axis-day'} style={{ left: scale.ahead(date), width: scale.day }}>{f.initial(date)}</span>
            ))}
        </>
    );
}

function Strip({ unit, scale, orders, show }: {
    unit: Equipment; scale: Scale; orders: PlantOrder[];
    show: (event: PointerEvent, hint: { text: string; detail: string } | null) => void;
}) {
    const { t, f } = useWords();
    const { router } = useDevice();
    const { width, now, day } = scale;
    const stops = unit.life.filter(([state]) => state === 'failed' || state === 'serviced');
    const ahead = Object.entries(Object.groupBy(orders, order => {
        const date = order.plannedFor ?? order.dueOn, isLate = date < scale.today;
        return isLate ? scale.today : date;  // lo vencido se acumula en hoy
    })).filter(([date]) => scale.ahead(date) < width) as [string, PlantOrder[]][];

    /** Lo que hay bajo el puntero, con margen para las paradas más finas. */
    function look(event: MouseEvent<SVGSVGElement>) {
        const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
        if (x > now) {
            const [, group] = ahead.find(([date]) => x >= scale.ahead(date) && x < scale.ahead(date) + day) ?? [];
            return { group, stretch: undefined };
        }
        const near = ([, from, to]: Stretch) => Math.max(scale.past(from) - x, x - Math.max(scale.past(to), scale.past(from) + THINNEST), 0);
        const stop = stops.filter(s => near(s) < 5).sort((a, b) => near(a) - near(b))[0];
        return { group: undefined, stretch: stop ?? unit.life.find(([, from, to]) => scale.past(from) <= x && x <= scale.past(to)) };
    }
    function point(event: PointerEvent<SVGSVGElement>) {
        const { group, stretch } = look(event);
        if (group) {
            const [first] = group;
            const date = first!.plannedFor ?? first!.dueOn;
            show(event, { text: group.map(o => o.title).join(', '), detail: first!.plannedFor ? t.plannedOn(f.day(date, scale.today)) : t.dueUnplanned(f.day(date, scale.today)) });
        } else if (stretch) {
            const [state, from, to, , title] = stretch, isNow = stretch === unit.life.at(-1);
            show(event, {
                text: title ?? t.state[state],
                detail: `${t.lasted(f.span((to - from) / 3600), isNow)} (${isNow ? t.since(f.moment(from * 1000, scale.today)) : t.fromTo(f.day(dateOf(from * 1000), scale.today), f.day(dateOf(to * 1000), scale.today))})`,
            });
        } else show(event, null);
    }
    function open(event: MouseEvent<SVGSVGElement>) {
        const { group, stretch } = look(event);
        const order = group?.[0]?.id ?? stretch?.[3];
        if (order) router.go(withOrder(router.path(), order));
    }

    return (
        // biome-ignore lint/a11y/useKeyWithClickEvents: es un atajo, las mismas órdenes se abren desde la hoja de vida del equipo
        <svg width={width} height={HEIGHT} role="img" onPointerMove={point} onClick={open}
            aria-label={t.stripLabel(unit.tag, t.state[unit.state], stops.filter(s => s[0] === 'failed').length, stops.filter(s => s[0] === 'serviced').length)}>
            {scale.ticks.map(({ x, date }) => <line key={date} className="grid" x1={x} x2={x} y2={HEIGHT} />)}
            <rect className="ahead" x={now} width={width - now} height={HEIGHT} />
            <line className="base" x2={width} y1={BASE} y2={BASE} />
            {unit.life.map(([state, from, to]) => {
                const x = scale.past(from), length = scale.past(to) - x;
                if (state === 'running') return <rect key={from} className="running" x={x} y={BASE - 9} width={length} height={9} />;
                if (state === 'standby') return <rect key={from} className="standby" x={x} y={BASE - 2} width={length} height={2} />;
                return (
                    <g key={from}>
                        <rect className="gap" x={x} y={BASE - 9} width={Math.max(length, THINNEST)} height={9} />
                        <rect className={state} x={x} y={BASE} width={Math.max(length, THINNEST)} height={9} />
                    </g>
                );
            })}
            {ahead.map(([date, group]) => {
                const isStop = group.some(o => o.needsStop), isPlanned = group.some(o => o.plannedFor);
                return <rect key={date} className={`${isPlanned ? 'planned' : 'due'}${group.some(o => o.failure) ? ' repair' : ''}`}
                    x={scale.ahead(date) + 2.5} y={isStop ? BASE : BASE - 1.5} width={Math.max(day - 5, 3)} height={isStop ? 8 : 3} />;
            })}
            <line className="now" x1={now} x2={now} y2={HEIGHT} />
        </svg>
    );
}

function Sample({ kind }: { kind: 'running' | 'standby' | 'failed' | 'serviced' | 'planned' | 'due' }) {
    const [y, height] = { running: [1, 9], standby: [8, 2], failed: [10, 9], serviced: [10, 9], planned: [8.5, 3], due: [10, 8] }[kind];
    return (
        <svg width="18" height="20" aria-hidden="true">
            <line className="base" x2="18" y1="10" y2="10" />
            <rect className={kind} x="2.5" y={y} width="13" height={height} />
        </svg>
    );
}
