import { type Db, one } from './db.ts';
import type { Person } from './orders.ts';

const ROUNDS = 600_000;  // lo que recomienda OWASP para PBKDF2 con SHA-256
const DAYS = 14;
const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const digest = async (text: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));

async function derive(password: string, salt: string) {
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: ROUNDS }, key, 256));
}

export async function hashPassword(password: string) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return `${salt}:${await derive(password, salt)}`;
}

function same(a: string, b: string) {
    let difference = a.length ^ b.length;
    for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
    return difference === 0;
}

/** Devuelve el secreto de la sesión, o null si el nombre o la contraseña no van. */
export async function logIn(db: Db, name: string, password: string) {
    const person = await one<{ id: number; password: string | null }>(db, 'SELECT id, password FROM people WHERE lower(name) = lower($1)', [name.trim()]);
    // Con un nombre que no existe se hace la misma cuenta: si contestara más rápido, se podría adivinar quién tiene usuario
    const [salt, hash] = (person?.password ?? 'x:x').split(':') as [string, string];
    if (!same(await derive(password, salt), hash) || !person) return null;
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await db.query('DELETE FROM sessions WHERE expires_at < clock()');
    await db.query(`INSERT INTO sessions (token_hash, person_id, expires_at) VALUES ($1, $2, clock() + interval '${DAYS} days')`,
        [await digest(token), person.id]);
    return token;
}

export async function whoIs(db: Db, token: string) {
    return one<Person>(db, `SELECT p.id, p.name, p.role, p.trade FROM sessions s JOIN people p ON p.id = s.person_id
        WHERE s.token_hash = $1 AND s.expires_at > clock()`, [await digest(token)]);
}

export async function logOut(db: Db, token: string) {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [await digest(token)]);
}
