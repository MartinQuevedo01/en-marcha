import { type ReactNode, useId } from 'react';
import { Rejected } from '../client.ts';
import { useWords } from '../language.tsx';

/** Mientras llegan los datos, o si no llegaron. */
export function Waiting({ error }: { error: Error | null }) {
    const { t } = useWords();
    if (!error) return <p className="waiting">{t.loading}</p>;
    return <p className="waiting" role="alert">{error instanceof Rejected && error.status === 404 ? t.notFound : t.unreachable}</p>;
}

/** Por qué no se pudo hacer lo que se pidió. */
export function Problem({ error }: { error: Error | null }) {
    const { t } = useWords();
    if (!error) return null;
    return <p className="problem" role="alert">{error instanceof Rejected ? t.refusal(error.code) : t.unreachable}</p>;
}

/** Elegir una entre pocas opciones, todas a la vista. */
export function Choice<Value extends string | number>({ name, value, options, onChange }: {
    name: string; value: Value; options: { value: Value; label: ReactNode }[]; onChange: (value: Value) => void;
}) {
    const id = useId();
    return (
        <div className="choice" role="radiogroup">
            {options.map(option => (
                <label key={option.value}>
                    <input type="radio" name={`${name}${id}`} checked={option.value === value} onChange={() => onChange(option.value)} />
                    <span>{option.label}</span>
                </label>
            ))}
        </div>
    );
}
