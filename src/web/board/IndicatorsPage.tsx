import { useState } from 'react';
import type { Indicators } from '../../shared/views.ts';
import { useWords } from '../language.tsx';
import { useIndicators } from '../queries.ts';
import { Choice, Waiting } from './parts.tsx';
import { Tag } from './Tag.tsx';

/** Cómo viene andando la planta: qué equipos se llevan las horas, de qué fallan y si el plan se cumple. */
export function IndicatorsPage() {
    const { t, f } = useWords();
    const [days, setDays] = useState(365);
    const { data, error } = useIndicators(days);
    if (!data) return <Waiting error={error} />;
    const units = data.equipment.filter(e => e.failures > 0 || e.failed > 0).slice(0, 8);
    const failures = data.equipment.reduce((sum, e) => sum + e.failures, 0);
    const done = data.months.reduce((sum, m) => ({ onTime: sum.onTime + m.onTime, all: sum.all + m.onTime + m.late }), { onTime: 0, all: 0 });
    return (
        <>
            <header className="page-head">
                <h1>{t.failuresIn(failures, t.period(days))}</h1>
                <Choice name="period" value={days} onChange={setDays} options={[30, 90, 365].map(value => ({ value, label: t.range(value) }))} />
            </header>
            <section>
                <h2>{t.mostStopped}</h2>
                {units.length === 0 ? <p>{t.noFailuresAtAll}</p> : <Units units={units} />}
                <p className="note">{t.indicatorsNote}</p>
            </section>
            <div className="columns">
                {data.causes.length > 0 && (
                    <section>
                        <h2>{t.causes}</h2>
                        <Bars rows={data.causes.map(c => ({ name: c.name, value: c.hours, text: `${f.span(c.hours)}`, detail: t.times(c.count) }))} />
                    </section>
                )}
                {data.duties.length > 0 && (
                    <section>
                        <h2>{t.uncovered}</h2>
                        <Bars rows={data.duties.slice(0, 6).map(d => ({ name: d.name, value: d.hours, text: f.span(d.hours), detail: '' }))} />
                        <p className="note">{t.uncoveredNote}</p>
                    </section>
                )}
            </div>
            {data.months.length > 1 && (
                <section>
                    <h2>{t.compliance(f.percent(done.onTime / done.all, 0))}<span className="key on-time">{t.onTime}</span><span className="key serviced">{t.late}</span></h2>
                    <Months months={data.months} />
                </section>
            )}
        </>
    );
}

function Units({ units }: { units: Indicators['equipment'] }) {
    const { t, f } = useWords();
    const top = Math.max(...units.map(u => u.failed + u.serviced));
    return (
        <table className="units">
            <thead><tr>
                <th>{t.unit}</th><th className="wide">{t.hoursStopped}<span className="key failed">{t.byFailure}</span><span className="key serviced">{t.byMaintenance}</span></th>
                <th className="number">{t.failures}</th><th className="number">{t.mtbf}</th><th className="number">{t.mttr}</th><th className="number">{t.availability}</th>
            </tr></thead>
            <tbody>
                {units.map(u => (
                    <tr key={u.tag}>
                        <th scope="row"><Tag tag={u.tag} title={u.name} /></th>
                        <td><div className="bar" title={`${t.byFailure}: ${f.span(u.failed)}. ${t.byMaintenance}: ${f.span(u.serviced)}`}>
                            <span className="failed" style={{ width: `${(u.failed / top) * 85}%` }} />
                            <span className="serviced" style={{ width: `${(u.serviced / top) * 85}%` }} />
                            {f.number(u.failed + u.serviced)} h
                        </div></td>
                        <td className="number">{u.failures}</td>
                        <td className="number">{u.failures ? `${f.number(u.running / u.failures)} h` : ''}</td>
                        <td className="number">{u.failures ? f.span(u.failed / u.failures) : ''}</td>
                        <td className="number">{f.percent(1 - (u.failed + u.serviced) / u.hours)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function Bars({ rows }: { rows: { name: string; value: number; text: string; detail: string }[] }) {
    const top = Math.max(...rows.map(r => r.value));
    return (
        <table className="bars">
            <tbody>
                {rows.map(row => (
                    <tr key={row.name}>
                        <th scope="row">{row.name}</th>
                        <td><div className="bar"><span className="failed" style={{ width: `${(row.value / top) * 65}%` }} />{row.text}{row.detail && <small>{row.detail}</small>}</div></td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function Months({ months }: { months: Indicators['months'] }) {
    const { t, f } = useWords();
    const top = Math.max(...months.map(m => m.onTime + m.late));
    return (
        <ol className="months">
            {months.map(({ month, onTime, late }) => (
                <li key={month} title={t.monthLabel(onTime, late)}>
                    {late > 0 && <>{late}<span className="late" style={{ height: `${(late / top) * 100}px` }} /></>}
                    <span className="on-time" style={{ height: `${(onTime / top) * 100}px` }}>{onTime > 9 && onTime}</span>
                    <small>{f.month(`${month}-15`)}</small>
                </li>
            ))}
        </ol>
    );
}
