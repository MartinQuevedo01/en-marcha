import { useState } from 'react';
import { useWords } from '../language.tsx';
import { usePlant } from '../queries.ts';
import { Choice, Waiting } from './parts.tsx';
import { Situation } from './Situation.tsx';
import { Strips } from './Strips.tsx';

const RANGES = [30, 90, 365];

export function PlantPage() {
    const { t } = useWords();
    const [days, setDays] = useState(90);
    const { data: plant, error } = usePlant(days);
    if (!plant) return <Waiting error={error} />;
    return (
        <>
            <Situation plant={plant} />
            <section>
                <header className="section-head">
                    <h2>{t.lifeOfEach}</h2>
                    <Choice name="range" value={days} onChange={setDays} options={RANGES.map(value => ({ value, label: t.range(value) }))} />
                </header>
                <Strips plant={plant} />
            </section>
        </>
    );
}
