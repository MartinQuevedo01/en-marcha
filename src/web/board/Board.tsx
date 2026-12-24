import { useDevice } from '../device.ts';
import { useWords } from '../language.tsx';
import { usePlant } from '../queries.ts';
import { useRoute } from '../router.ts';
import { EquipmentPage } from './EquipmentPage.tsx';
import { IndicatorsPage } from './IndicatorsPage.tsx';
import { OrderPanel } from './OrderPanel.tsx';
import { PlantPage } from './PlantPage.tsx';
import { StorePage } from './StorePage.tsx';
import { WeekPage } from './WeekPage.tsx';

const PAGES = { '': PlantPage, week: WeekPage, store: StorePage, indicators: IndicatorsPage };

/** El tablero de la jefatura de mantenimiento. */
export function Board() {
    const { t } = useWords();
    const { router, me, signOut } = useDevice();
    const { page, detail, order } = useRoute(router);
    const { data: plant } = usePlant(7);
    const Page = PAGES[page as keyof typeof PAGES] ?? PlantPage;
    return (
        <div className="board">
            <header className="masthead">
                <a className="plate" href="#/">{plant?.name ?? ''}</a>
                <nav aria-label={t.sections}>
                    {Object.keys(PAGES).map(key => (
                        <a key={key} href={`#/${key}`} aria-current={key === (page === 'equipment' ? '' : page) ? 'page' : undefined}>{t.page[key as keyof typeof PAGES]}</a>
                    ))}
                </nav>
                <p>{me.name}{signOut && <button type="button" onClick={signOut}>{t.signOut}</button>}</p>
            </header>
            <div className="workspace">
                <main>{page === 'equipment' ? <EquipmentPage key={detail} tag={detail} /> : <Page />}</main>
                {order !== null && <OrderPanel id={order} />}
            </div>
        </div>
    );
}
