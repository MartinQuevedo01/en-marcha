import { expect, test } from 'vitest';
import { hashPassword, logIn, logOut, whoIs } from '../src/server/auth.ts';
import { openPlant } from './plant.ts';

test('se entra con nombre y contraseña, y la sesión dura dos semanas', async () => {
    const plant = await openPlant();
    await plant.db.query("UPDATE people SET password = $1 WHERE name = 'Laura Paz'", [await hashPassword('una clave larga')]);

    expect(await logIn(plant.db, 'Laura Paz', 'otra')).toBeNull();
    expect(await logIn(plant.db, 'Nadie', 'una clave larga')).toBeNull();
    expect(await logIn(plant.db, 'Ramiro Soto', '')).toBeNull();  // sin contraseña cargada no se entra

    const token = (await logIn(plant.db, ' laura paz ', 'una clave larga'))!;
    expect(await whoIs(plant.db, token)).toMatchObject({ name: 'Laura Paz', role: 'chief' });
    expect(await whoIs(plant.db, `${token}0`)).toBeUndefined();
    const [saved] = await plant.db.query('SELECT token_hash FROM sessions');
    expect(JSON.stringify(saved)).not.toContain(token);  // en la base queda solo la huella

    await plant.clock('08:00', '2026-03-26');
    expect(await whoIs(plant.db, token)).toBeUndefined();
});

test('al salir, la sesión deja de servir', async () => {
    const plant = await openPlant();
    await plant.db.query("UPDATE people SET password = $1 WHERE name = 'Laura Paz'", [await hashPassword('x')]);
    const token = (await logIn(plant.db, 'Laura Paz', 'x'))!;
    await logOut(plant.db, token);
    expect(await whoIs(plant.db, token)).toBeUndefined();
});
