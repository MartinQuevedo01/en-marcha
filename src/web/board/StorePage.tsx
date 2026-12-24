import type { Part, Purchase } from '../../shared/views.ts';
import { useWords } from '../language.tsx';
import { useCommand, useStore } from '../queries.ts';
import { Problem, Waiting } from './parts.tsx';

/** El pañol: qué hay, qué ya tiene dueño y qué conviene pedir. */
export function StorePage() {
    const { t, f } = useWords();
    const { data: store, error } = useStore();
    const command = useCommand();
    if (!store) return <Waiting error={error} />;
    const needed = store.parts.filter(p => p.suggested > 0);
    const buy = (part: Part) => command.mutateAsync({ method: 'POST', path: `/parts/${part.id}/purchases`, body: { quantity: part.suggested } });
    return (
        <>
            <header className="page-head">
                <h1>{needed.length ? t.partsToBuy(needed.length) : t.partsEnough}</h1>
                {needed.length > 1 && (
                    <button type="button" className="primary" disabled={command.isPending} onClick={async () => { for (const part of needed) await buy(part); }}>{t.buyAll}</button>
                )}
            </header>
            <Problem error={command.error} />
            {store.purchases.length > 0 && (
                <section>
                    <h2>{t.onTheWay}</h2>
                    <ul className="purchases">
                        {store.purchases.map((purchase: Purchase) => (
                            <li key={purchase.id}>
                                <span>{purchase.part}: {f.number(purchase.quantity)} {purchase.unit}</span>
                                <span className={purchase.expectedOn < store.today ? 'alert' : ''}>{t.arrives(f.day(purchase.expectedOn, store.today))}</span>
                                <button type="button" disabled={command.isPending} onClick={() => command.mutate({ method: 'POST', path: `/purchases/${purchase.id}/receipt` })}>{t.itArrived}</button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            <table className="store">
                <thead><tr><th>{t.part}</th><th className="wide">{t.stockAgainstMinimum}</th><th className="number">{t.inStore}</th><th className="number">{t.claimed}</th><th /></tr></thead>
                <tbody>{store.parts.map(part => <Line key={part.id} part={part} today={store.today} buy={() => buy(part)} isBusy={command.isPending} />)}</tbody>
            </table>
            <p className="note">{t.storeNote}</p>
        </>
    );
}

function Line({ part, today, buy, isBusy }: { part: Part; today: string; buy: () => void; isBusy: boolean }) {
    const { t, f } = useWords();
    const top = Math.max(part.stock, part.minimum * 2, part.claimed, 1);
    const free = Math.max(part.stock - part.claimed, 0);
    return (
        <tr>
            <th scope="row">{part.name}<small>{part.code}</small></th>
            <td>
                <div className="stock" role="img" aria-label={t.stockLabel(f.number(free), f.number(part.claimed), f.number(part.minimum))}>
                    <span className="free" style={{ width: `${(free / top) * 100}%` }} />
                    <span className="claimed" style={{ width: `${(Math.min(part.claimed, part.stock) / top) * 100}%` }} />
                    <i style={{ left: `${(part.minimum / top) * 100}%` }} />
                </div>
            </td>
            <td className="number">{f.number(part.stock)} {part.unit}</td>
            <td className="number">{part.claimed > 0 && f.number(part.claimed)}</td>
            <td className="buy">
                {part.neededOn && <em className="alert">{t.runsOut(f.day(part.neededOn, today))}</em>}
                {part.suggested > 0 ? <button type="button" disabled={isBusy} onClick={buy}>{t.buy(f.number(part.suggested), f.number(part.leadDays))}</button>
                    : part.incoming > 0 && <small>{t.incoming(f.number(part.incoming), f.day(part.expectedOn!, today))}</small>}
            </td>
        </tr>
    );
}
