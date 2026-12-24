import { QueryClientProvider } from '@tanstack/react-query';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Language } from '../plant/plant.ts';
import type { Person } from '../shared/views.ts';
import { Board } from './board/Board.tsx';
import { overNetwork, Rejected, request, type Send } from './client.ts';
import { DeviceContext } from './device.ts';
import { Speak, useWords } from './language.tsx';
import { PLANT, Phone } from './phone/Phone.tsx';
import { createQueries } from './queries.ts';
import { inAddressBar } from './router.ts';
import '@fontsource-variable/archivo/wdth.css';
import './style.css';

const queries = createQueries();
const language: Language = navigator.language.startsWith('es') ? 'es' : 'en';
document.documentElement.lang = language;

const ME = 'me';
/** Quién usaba este celular la última vez: sin señal no se le puede preguntar al servidor. */
const lastPerson = (): Person | null => JSON.parse(localStorage.getItem(ME) ?? 'null');

function App() {
    const [me, setMe] = useState<Person | null | undefined>(undefined);  // undefined: todavía no se sabe

    async function check() {
        try {
            const person = await request<Person>(overNetwork, 'GET', '/me');
            localStorage.setItem(ME, JSON.stringify(person));
            setMe(person);
        } catch (error) {
            setMe(error instanceof Rejected ? null : lastPerson());
        }
    }
    async function signOut() {
        await overNetwork('DELETE', '/session').catch(() => {});
        // Lo que falta enviar se queda: sale cuando esa persona vuelva a entrar
        for (const key of [ME, PLANT]) localStorage.removeItem(key);
        queries.clear();
        setMe(null);
    }
    /** Si la sesión se venció, hay que entrar de nuevo. */
    const send = useCallback<Send>(async (method, path, body) => {
        const answer = await overNetwork(method, path, body);
        if (answer.status === 401) setMe(null);
        return answer;
    }, []);
    // biome-ignore lint/correctness/useExhaustiveDependencies: se pregunta una sola vez, al abrir
    useEffect(() => void check(), []);
    useEffect(() => {
        if (!me) return;
        const changes = new EventSource('/api/changes');
        const refresh = () => void queries.invalidateQueries();
        changes.addEventListener('changed', refresh);
        changes.addEventListener('open', refresh);  // si se corta vuelve solo, y mientras tanto pudo cambiar algo
        return () => changes.close();
    }, [me]);

    if (me === undefined) return null;
    if (me === null) return <SignIn done={check} />;
    const device = { send, me, router: inAddressBar, now: () => new Date(), storage: localStorage, signOut };
    return <DeviceContext value={device}>{me.role === 'chief' ? <Board /> : <Phone />}</DeviceContext>;
}

function SignIn({ done }: { done: () => void }) {
    const { t } = useWords();
    const [code, setCode] = useState('');
    async function send(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const { name, password } = Object.fromEntries(new FormData(event.currentTarget));
        try {
            await request(overNetwork, 'POST', '/session', { name, password });
            done();
        } catch (error) {
            setCode(error instanceof Rejected ? error.code : 'offline');
        }
    }
    return (
        <main className="sign-in">
            <h1>En marcha</h1>
            <form onSubmit={send}>
                <label>{t.name}<input name="name" autoComplete="username" required /></label>
                <label>{t.password}<input name="password" type="password" autoComplete="current-password" required /></label>
                {code && <p className="problem" role="alert">{code === 'offline' ? t.unreachable : t.refusal(code)}</p>}
                <button type="submit" className="primary">{t.signIn}</button>
            </form>
        </main>
    );
}

createRoot(document.getElementById('root')!).render(
    <QueryClientProvider client={queries}><Speak language={language}><App /></Speak></QueryClientProvider>,
);

/** Deja la aplicación guardada en el celular, para poder abrirla donde no hay señal. */
async function keepForOffline() {
    await navigator.serviceWorker.register('/sw.js');
    const loaded = performance.getEntriesByType('resource').map(entry => entry.name).filter(url => url.startsWith(`${location.origin}/assets/`));
    await (await caches.open('en-marcha')).addAll(['/', ...loaded]);
}
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => void keepForOffline().catch(console.warn));
