# En marcha

Sistema de mantenimiento para una planta industrial. Muestra qué equipo está parado, quién lo repara, qué repuesto falta y qué conviene hacer esta semana. Quien hace el trabajo lo lleva en el celular, y sigue andando cuando no hay señal.

**[Abrir la demo](https://martinquevedo01.github.io/en-marcha/)**, con todo el sistema corriendo en tu navegador, base de datos incluida. *[Read this in English](README.en.md).*

![A la izquierda, el tablero: dos compresores parados y la vida de cada equipo en los últimos 90 días. A la derecha, el celular de la electricista que está reparando uno.](docs/plant.es.png)

## Dos minutos de recorrido

1. Anoche se paró el K-202 y la compresión de gas quedó con un equipo de los dos que necesita. Tocá **Dárselo hoy a Nadia Vega**.
2. La orden aparece en su celular. Empezala, cortá la energía, poné el candado y hacé las tareas. Mientras tanto pasa el tiempo.
3. **Cortale la señal** en la mitad y terminá igual. El tablero no se entera hasta que vuelve, y ahí queda registrado a la hora en que pasó de verdad.
4. **Dejá pasar una semana** y mirá qué cambia: otros equipos fallan, los repuestos llegan, y lo que nadie programó se vence.

## Qué tiene

- **La vida de cada equipo en una tira**, como un tacógrafo: sobre la línea anduvo, debajo estuvo parado. La distancia entre las marcas rojas es el tiempo entre fallas, y a la derecha de "hoy" se ve cuándo va a parar.
- **Preventivos por horas de marcha o por calendario.** Los de horas se traducen a una fecha según cuánto viene andando cada equipo.
- **La semana del taller**, para arrastrar tarjetas o dejar que las reparta el sistema: primero lo que tiene corta a la planta, después las otras fallas y al final los preventivos. No programa un trabajo antes de que llegue su repuesto, ni para un equipo cuando su reserva está rota.
- **Órdenes con candado y tarjeta.** No se puede marcar ninguna tarea antes de cortar la energía, y el candado se saca al final. Una medición fuera de rango abre otra orden sola.
- **Repuestos con dueño.** Que haya uno en el estante no alcanza si ya es de una orden anterior.
- **Indicadores** que salen de lo que pasó, sin cargar nada aparte: tiempo entre fallas, tiempo de reparación, disponibilidad y servicios que quedaron cortos.

![La semana: una fila por persona, una columna por día y las órdenes como tarjetas.](docs/week.es.png)

## Cómo está hecho

React, Node y PostgreSQL, con TypeScript de punta a punta y SQL escrito a mano.

```mermaid
flowchart TD
    T["Tablero (React)"] --> A["API (Hono)"]
    C["Celular (React), con lo que falta enviar"] --> A
    A --> R["Reglas y consultas (TypeScript y SQL)"]
    V["Vida simulada de la planta"] --> R
    R --> P[("PostgreSQL")]
```

**La vida de un equipo es una lista de intervalos.** La tabla [`states`](src/server/schema.sql) guarda desde cuándo y hasta cuándo estuvo en marcha, en reserva, fallado o en mantenimiento, y una restricción `EXCLUDE` impide que dos se superpongan. Las horas de marcha, los indicadores y el dibujo salen de ahí. No hay contadores que se puedan desincronizar.

**Las mismas reglas en el servidor y en el celular.** Lo que se puede hacer con una orden está en [una función sin efectos](src/shared/order.ts). El celular la usa para mostrar el resultado enseguida y [guarda lo que hizo la persona](src/web/phone/outbox.ts) hasta que haya señal. Cada acción lleva un identificador y la hora en que pasó, así que mandarla dos veces no la repite y llegar tarde no la cambia de hora.

**La API no sabe dónde corre.** Pide la base por [una interfaz de dos métodos](src/server/db.ts). En el servidor la cumple `pg`; en la demo, [PGlite](https://pglite.dev), que es PostgreSQL compilado a WebAssembly, adentro de un *Web Worker*. Por eso la demo no imita al sistema: es el sistema.

**El reloj también se puede cambiar.** Todo lo que pregunta la hora pasa por una función SQL, y las pruebas y la demo ponen otra que se adelanta a mano. La [simulación](src/plant/simulation.ts) que hace fallar los equipos y trabajar a la gente usa las mismas funciones que la API. Con ella se generó el año de historia del ejemplo.

## Correrlo

Con Docker:

```bash
docker compose up -d
docker compose logs app   # la contraseña
```

Queda en http://localhost:8000. Para entrar como jefa de mantenimiento, el nombre es `Laura Paz`; para ver el celular, `Nadia Vega`, `Tomás Ruiz`, `Ramiro Soto` o `Julián Mora`. La contraseña es la misma para todos: la que esté en `PASSWORD` o, si no hay ninguna, una al azar que se escribe en el registro la primera vez. `PLANT_LANGUAGE=en` carga la planta en inglés.

Sin Docker hacen falta Node 22.18 o más nuevo y un PostgreSQL:

```bash
npm install && npm run build
DATABASE_URL=postgresql://usuario:clave@localhost/en_marcha npm start
npm run demo    # solo la demo, sin base ni servidor
```

## Pruebas

```bash
npm test                                             # con PostgreSQL en WebAssembly, sin instalar nada
DATABASE_URL=postgresql://… npm test                 # lo mismo con uno de verdad, y además el servidor completo
npm run build:demo && node checks/demo.mjs           # usa la demo en Chrome
```

En cada cambio, GitHub corre las pruebas con las dos bases, levanta el sistema con Docker y lo usa como lo usarían dos personas, una de ellas con un celular que se queda sin señal. La demo se publica solo si todo eso pasa.

## Hasta dónde llega

- La planta es inventada y su historia es simulada. Los intervalos, los límites y los repuestos son razonables, pero no salen de ninguna planta real, y el sistema no se usó en una.
- Los equipos, los planes y las personas se cargan [en un archivo](src/plant/plant.ts). No hay pantallas para darlos de alta.
- El reparto de la semana es una heurística simple, no un optimizador, y supone jornadas de ocho horas para todos.
- La hora es la de Argentina para todos.
