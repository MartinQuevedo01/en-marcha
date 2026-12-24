import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DAY, HOUR } from '../plant/clock.ts';
import type { Language } from '../plant/plant.ts';
import type { Person } from '../shared/views.ts';
import { Board } from '../web/board/Board.tsx';
import { type Send, Unreachable } from '../web/client.ts';
import { type Device, DeviceContext } from '../web/device.ts';
import { dateOf } from '../web/format.ts';
import { Speak, useWords } from '../web/language.tsx';
import { Phone } from '../web/phone/Phone.tsx';
import { createQueries } from '../web/queries.ts';
import { inAddressBar, inMemory } from '../web/router.ts';
import '@fontsource-variable/archivo/wdth.css';
import '../web/style.css';
import './demo.css';
import { demoTexts } from './texts.ts';
import { World } from './world.ts';

const CODE = 'https://github.com/MartinQuevedo01/en-marcha';
const SIZE = 5_700_000;  // lo que baja, más o menos
const language: Language = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'es';
const words = demoTexts[language];
document.documentElement.lang = language;
document.title = words.title;

const world = new World();
const boardQueries = createQueries();
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function Demo() {
    const [share, setShare] = useState(0);
    const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
    useEffect(() => {
        let bytes = 0;
        world.open(language, more => { bytes += more; setShare(Math.min(bytes / SIZE, 1)); }).then(() => setState('ready'), error => { console.error(error); setState('failed'); });
    }, []);
    if (state === 'ready') return <Stage />;
    return (
        <main className="opening">
            <h1>{words.loading}</h1>
            <p role="status">{state === 'failed' ? words.failed : words.loadingWhat}</p>
            {state === 'loading' && <progress value={share < 1 ? share : undefined} />}
        </main>
    );
}

/** El tablero de la jefatura, el celular de alguien del equipo y un reloj que se puede adelantar. */
function Stage() {
    const { f } = useWords();
    const [crew] = useState(() => world.people.filter(p => p.role === 'technician'));
    const [phoneQueries] = useState(() => new Map<number, QueryClient>(crew.map(p => [p.id, createQueries()])));  // cada celular sabe lo suyo
    const [person, setPerson] = useState(() => crew.find(p => p.trade === 'electrical')!);
    const [hasSignal, setSignal] = useState(true);
    const [now, setNow] = useState(world.now);
    const [isPassing, setPassing] = useState(false);
    const [view, setView] = useState<'board' | 'phone'>('board');

    const refresh = useCallback(async () => {
        setNow(world.now);
        await Promise.all([boardQueries, ...phoneQueries.values()].map(queries => queries.invalidateQueries()));
    }, [phoneQueries]);
    const advance = useCallback(async (until: number) => {
        const passed = world.advance(until);
        setNow(world.now);
        await passed;
        await refresh();
    }, [refresh]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de persona
    useEffect(() => void world.pickUp(person.id).then(refresh), [person]);
    useEffect(() => { if (hasSignal) dispatchEvent(new Event('online')); void refresh(); }, [hasSignal, refresh]);

    /** De a ratos, para que se vea cómo cambia la planta. */
    async function pass(time: number) {
        setPassing(true);
        const until = world.now + time, step = time > DAY ? 12 * HOUR : 4 * HOUR;
        while (world.now < until) await Promise.all([advance(Math.min(world.now + step, until)), pause(120)]);
        setPassing(false);
    }

    const chief = useMemo<Device>(() => ({
        send: tellOthers(world.sendAs(world.people[0]!.id), refresh), me: world.people[0]!, router: inAddressBar, now: () => new Date(world.now), storage: inPage(),
    }), [refresh]);

    return (
        <div className={`stage show-${view}`}>
            <header className="time-bar">
                <p className="time"><strong>{f.clock(now)}</strong> {f.longDay(dateOf(now))}</p>
                <div className="pass">
                    <span id="pass">{words.pass}</span>
                    {([['hour', HOUR], ['day', DAY], ['week', 7 * DAY]] as const).map(([name, time]) => (
                        <button key={name} type="button" disabled={isPassing} aria-describedby="pass" onClick={() => pass(time)}>{words[name]}</button>
                    ))}
                </div>
                <p className="about">{words.about} <a href={CODE}>{words.code}</a> <a href={language === 'es' ? '?lang=en' : '?'} hrefLang={language === 'es' ? 'en' : 'es'}>{words.other}</a></p>
                <div className="views" role="tablist">
                    {(['board', 'phone'] as const).map(name => <button key={name} type="button" role="tab" aria-selected={view === name} onClick={() => setView(name)}>{words[name]}</button>)}
                </div>
            </header>
            <DeviceContext value={chief}><QueryClientProvider client={boardQueries}><Board /></QueryClientProvider></DeviceContext>
            <section className="pocket">
                <header>
                    <label>{words.phoneOf} <select value={person.id} onChange={event => setPerson(crew.find(p => p.id === Number(event.target.value))!)}>
                        {crew.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select></label>
                    <label className="signal"><input type="checkbox" checked={hasSignal} onChange={event => setSignal(event.target.checked)} />{hasSignal ? words.signal : words.noSignal}</label>
                </header>
                <div className="device">
                    <PhoneOf key={person.id} person={person} queries={phoneQueries.get(person.id)!} hasSignal={hasSignal} refresh={refresh} advance={advance} />
                </div>
            </section>
        </div>
    );
}

const phones = new Map<number, Pick<Device, 'router' | 'storage'>>();
const signal = { isOn: true };

function PhoneOf({ person, queries, hasSignal, refresh, advance }: {
    person: Person; queries: QueryClient; hasSignal: boolean; refresh: () => void; advance: (until: number) => void;
}) {
    signal.isOn = hasSignal;
    const device = useMemo<Device>(() => {
        if (!phones.has(person.id)) phones.set(person.id, { router: inMemory(), storage: inPage() });
        const send = tellOthers(world.sendAs(person.id), refresh);
        return {
            ...phones.get(person.id)!, me: person, now: () => new Date(world.now),
            send: (...request) => (signal.isOn ? send(...request) : Promise.reject(new Unreachable())),
            worked: minutes => advance(world.now + minutes * 60_000),
        };
    }, [person, refresh, advance]);
    return <DeviceContext value={device}><QueryClientProvider client={queries}><Phone /></QueryClientProvider></DeviceContext>;
}

/** En el servidor de verdad los avisos llegan por la red. Acá alcanza con refrescar después de cada cambio. */
function tellOthers(send: Send, refresh: () => void): Send {
    return async (method, path, body) => {
        const answer = await send(method, path, body);
        if (method !== 'GET' && answer.status < 400) refresh();
        return answer;
    };
}

/** Lo que en un celular de verdad queda guardado, acá dura lo que dura la página. */
function inPage(): Device['storage'] {
    const items = new Map<string, string>();
    return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value); } };
}

createRoot(document.getElementById('root')!).render(<Speak language={language}><Demo /></Speak>);
