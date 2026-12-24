import type { Language } from '../plant/plant.ts';

/** Se muestra la hora de la planta, esté donde esté quien mira. */
const ZONE = 'America/Argentina/Buenos_Aires';
const DAY = 86_400_000;

const noon = (date: string) => new Date(`${date}T12:00:00Z`);
export const addDays = (date: string, days: number) => new Date(noon(date).getTime() + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((noon(to).getTime() - noon(from).getTime()) / DAY);
export const weekday = (date: string) => noon(date).getUTCDay();
export const isWeekend = (date: string) => weekday(date) % 6 === 0;

const dates = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE });
/** El día de la planta en que cae un instante. */
export const dateOf = (time: string | number | Date) => dates.format(new Date(time));
/** La medianoche con que empieza un día, en segundos. */
export const startOf = (date: string) => Date.parse(`${date}T00:00:00-03:00`) / 1000;

export function createFormat(language: Language) {
    const locale = language === 'es' ? 'es-AR' : 'en-US';
    const make = (options: Intl.DateTimeFormatOptions, timeZone = 'UTC') => new Intl.DateTimeFormat(locale, { timeZone, ...options });
    const formats = {
        clock: make({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, ZONE),
        weekday: make({ weekday: 'short' }),
        date: make({ day: 'numeric', month: 'numeric', year: 'numeric' }),
        long: make({ weekday: 'long', day: 'numeric', month: 'long' }),
        month: make({ month: 'short' }),
        initial: make({ weekday: 'narrow' }),
    };
    const near = language === 'es' ? { '-1': 'ayer', 0: 'hoy', 1: 'mañana' } : { '-1': 'yesterday', 0: 'today', 1: 'tomorrow' };
    const number = (value: number, digits = 0) => value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });

    const weekdayOf = (date: string) => formats.weekday.format(noon(date)).replace('.', '');
    function day(date: string, today: string) {
        const [, month, number] = date.split('-').map(Number);
        const away = daysBetween(today, date);
        if (Math.abs(away) > 300) return formats.date.format(noon(date));  // con el año, para que no se confunda
        return near[away as 0] ?? `${weekdayOf(date)} ${language === 'es' ? `${number}/${month}` : `${month}/${number}`}`;
    }
    const clock = (time: string | number | Date) => formats.clock.format(new Date(time));
    const span = (hours: number) => {
        const minutes = Math.round(hours * 60);
        if (minutes < 60) return `${minutes} min`;
        if (hours < 48) return minutes % 60 && hours < 10 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${number(hours)} h`;
        return `${number(hours / 24)} ${language === 'es' ? 'días' : 'days'}`;
    };
    return {
        number, day, clock, span,
        minutes: (minutes: number) => span(minutes / 60),
        moment(time: string | number | Date, today: string) {
            return `${day(dateOf(time), today)} ${language === 'es' ? 'a las' : 'at'} ${clock(time)}`;
        },
        measure: (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 3 }),
        percent: (share: number, digits = 1) => share.toLocaleString(locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }),
        longDay: (date: string) => formats.long.format(noon(date)).replace(',', ''),
        /** "24 al 30 de diciembre" */
        days: (from: string, to: string) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' }).formatRange(noon(from), noon(to)).replaceAll('\u2009', ' '),
        month: (date: string) => formats.month.format(noon(date)).replace('.', ''),
        initial: (date: string) => formats.initial.format(noon(date)),
        weekday: weekdayOf,
    };
}
export type Format = ReturnType<typeof createFormat>;
