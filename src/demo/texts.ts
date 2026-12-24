import type { Language } from '../plant/plant.ts';

const es = {
    title: 'En marcha: mantenimiento de una planta de gas',
    loading: 'Abriendo la planta',
    loadingWhat: 'Baja una base PostgreSQL completa, que va a correr acá, en tu navegador. Nada de lo que hagas sale de esta página.',
    failed: 'No se pudo abrir la demo. Probá de nuevo con la última versión de Chrome, Edge, Firefox o Safari.',
    about: 'Demo con una planta inventada. Todo corre en tu navegador.',
    code: 'Ver el código',
    other: 'English',
    pass: 'Dejar pasar', hour: 'una hora', day: 'un día', week: 'una semana',
    restart: 'Empezar de nuevo',
    board: 'Tablero', phone: 'Celular',
    phoneOf: 'El celular de',
    signal: 'Con señal', noSignal: 'Sin señal',
};
const en: typeof es = {
    title: 'En marcha: maintenance for a gas plant',
    loading: 'Opening the plant',
    loadingWhat: 'It downloads a full PostgreSQL database that will run right here, in your browser. Nothing you do leaves this page.',
    failed: "The demo couldn't open. Try again with the latest Chrome, Edge, Firefox or Safari.",
    about: 'A demo with a made-up plant. Everything runs in your browser.',
    code: 'See the code',
    other: 'Español',
    pass: 'Let time pass:', hour: 'one hour', day: 'one day', week: 'one week',
    restart: 'Start over',
    board: 'Board', phone: 'Phone',
    phoneOf: 'The phone of',
    signal: 'Signal on', noSignal: 'No signal',
};
export const demoTexts: Record<Language, typeof es> = { es, en };
