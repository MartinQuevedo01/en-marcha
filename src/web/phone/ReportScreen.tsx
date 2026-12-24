import { useState } from 'react';
import type { Plant } from '../../shared/views.ts';
import { useDevice } from '../device.ts';
import { useWords } from '../language.tsx';
import { unitsOf } from '../plant.ts';
import type { Report } from './outbox.ts';

/** Avisar que un equipo falló, parado al lado del equipo: qué equipo, qué le pasa y listo. */
export function ReportScreen({ plant, send }: { plant: Plant; send: (report: Omit<Report, 'id' | 'at'>) => void }) {
    const { t } = useWords();
    const { router } = useDevice();
    const [tag, setTag] = useState('');
    const [repair, setRepair] = useState<{ id: number; title: string } | null>(null);
    const [note, setNote] = useState('');
    const units = unitsOf(plant).filter(unit => unit.state !== 'failed');
    const unit = units.find(u => u.tag === tag);
    return (
        <article className="job-screen">
            <button type="button" className="back" onClick={() => router.go('')}>{t.back}</button>
            <h1>{t.reportFailure}</h1>
            <label>{t.whichUnit}
                <select value={tag} onChange={event => { setTag(event.target.value); setRepair(null); }}>
                    <option value="" disabled>{t.choose}</option>
                    {units.map(u => <option key={u.tag} value={u.tag}>{u.tag}, {u.name}</option>)}
                </select>
            </label>
            {unit && (
                <fieldset className="reasons">
                    <legend>{t.whatHappensToIt}</legend>
                    {plant.repairs.filter(r => r.kind === unit.kind).map(option => (
                        <button key={option.id} type="button" className="wide" aria-pressed={option.id === repair?.id} onClick={() => setRepair(option)}>{option.title}</button>
                    ))}
                </fieldset>
            )}
            {unit && repair && (
                <>
                    <label>{t.noteOptional}<textarea rows={2} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
                    <button type="button" className="wide danger" onClick={() => send({ tag, repair: repair.id, title: repair.title, note: note.trim() })}>{t.stopAndReport(tag)}</button>
                </>
            )}
        </article>
    );
}
