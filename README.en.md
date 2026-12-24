# En marcha

*En marcha* is Spanish for "up and running". It is a maintenance system for an industrial plant: it shows which unit is down, who is repairing it, which part is missing and what should be done this week. The people doing the work carry it on their phones, and it keeps working without a signal.

**[Open the demo](https://martinquevedo01.github.io/en-marcha/?lang=en)**, with the whole system running in your browser, database included. *[Leer en español](README.md).*

![On the left, the board: two compressors down and the life of each unit over the last 90 days. On the right, the phone of the electrician who is repairing one of them.](docs/plant.en.png)

## A two-minute tour

1. Last night K-202 tripped, and gas compression is down to one of the two units it needs. Press **Give it to Nadia Vega today**.
2. The order shows up on her phone. Start it, shut off the energy, put on the lock and do the tasks. Time passes while you work.
3. **Turn off her signal** halfway through and finish anyway. The board hears nothing until the signal is back, and then everything is recorded at the time it really happened.
4. **Let a week pass** and see what changes: other units fail, parts arrive, and whatever nobody scheduled becomes overdue.

## What it does

- **The life of each unit on a strip**, like a tachograph: above the line it was running, below it was stopped. The distance between red marks is the time between failures, and to the right of "today" you can see when it is going to stop.
- **Preventive work by running hours or by calendar.** Hours are turned into a date using how much each unit has been running.
- **The workshop's week**, to drag cards around or let the system hand them out: first whatever leaves the plant short, then the other failures, then preventive work. It won't schedule a job before its part arrives, or stop a unit while its backup is broken.
- **Lockout first.** No task can be checked before the energy is off, and the lock comes off last. A reading out of range opens another order by itself.
- **Parts with an owner.** One on the shelf is not enough if an earlier order already claimed it.
- **Indicators** that come from what happened, with nothing extra to fill in: time between failures, repair time, availability and services that ran short.

![The week: one row per person, one column per day and the orders as cards.](docs/week.en.png)

## How it is built

React, Node and PostgreSQL, with TypeScript end to end and hand-written SQL. Comments in the code are in Spanish.

```mermaid
flowchart TD
    T["Board (React)"] --> A["API (Hono)"]
    C["Phone (React), with whatever is waiting to be sent"] --> A
    A --> R["Rules and queries (TypeScript and SQL)"]
    V["Simulated life of the plant"] --> R
    R --> P[("PostgreSQL")]
```

**The life of a unit is a list of intervals.** The [`states`](src/server/schema.sql) table stores from when until when a unit was running, on standby, failed or under maintenance, and an `EXCLUDE` constraint keeps them from overlapping. Running hours, indicators and the drawing all come from there. There are no counters to drift out of sync.

**The same rules on the server and on the phone.** What can be done to an order lives in [one pure function](src/shared/order.ts). The phone uses it to show the result right away and [keeps what the person did](src/web/phone/outbox.ts) until there is a signal. Every action carries an identifier and the time it happened, so sending it twice doesn't repeat it and arriving late doesn't change its time.

**The API doesn't know where it runs.** It talks to the database through [an interface with two methods](src/server/db.ts). On the server that is `pg`; in the demo it is [PGlite](https://pglite.dev), PostgreSQL compiled to WebAssembly, inside a Web Worker. So the demo doesn't imitate the system: it is the system.

**The clock can be replaced too.** Everything that asks for the time goes through one SQL function, and the tests and the demo swap it for one that is moved by hand. The [simulation](src/plant/simulation.ts) that makes units fail and people work calls the same functions as the API. It also generated the year of history in the example.

## Running it

With Docker:

```bash
PLANT_LANGUAGE=en docker compose up -d
docker compose logs app   # the password
```

It listens on http://localhost:8000. Sign in as `Laura Paz` for the maintenance chief's board, or as `Nadia Vega`, `Tomás Ruiz`, `Ramiro Soto` or `Julián Mora` for the phone. Everyone has the same password: the one in `PASSWORD` or, if there is none, a random one written to the log the first time.

Without Docker you need Node 22.18 or newer and a PostgreSQL server:

```bash
npm install && npm run build
DATABASE_URL=postgresql://user:password@localhost/en_marcha PLANT_LANGUAGE=en npm start
npm run demo    # just the demo, with no database or server
```

## Tests

```bash
npm test                                             # with PostgreSQL in WebAssembly, nothing to install
DATABASE_URL=postgresql://… npm test                 # the same against a real one, plus the whole server
npm run build:demo && node checks/demo.mjs           # uses the demo in Chrome
```

On every change, GitHub runs the tests on both databases, starts the system with Docker and uses it the way two people would, one of them with a phone that loses its signal. The demo is only published if all of that passes.

## Where it stops

- The plant is made up and its history is simulated. The intervals, limits and parts are reasonable, but they don't come from a real plant, and the system hasn't been used in one.
- Units, plans and people are loaded [from a file](src/plant/plant.ts). There are no screens to add them.
- Handing out the week is a simple heuristic, not an optimizer, and it assumes eight-hour shifts for everyone.
- Everyone sees the time in Argentina.
