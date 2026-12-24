import { type Db, one } from './db.ts';
import { Conflict, NotFound } from './errors.ts';

/**
 * Reparte el stock entre las órdenes, primero las que se hacen antes. A la que no le alcanza le
 * falta ese repuesto, aunque en el estante se vea que hay: ya es de otra.
 */
export const SHORTAGES = `
    SELECT c.order_id, c.part_id, p.name, least(c.quantity, c.claimed - p.stock) AS missing,
           (SELECT min(b.expected_on) FROM purchases b WHERE b.part_id = p.id AND b.received_at IS NULL) AS arrives_on
    FROM (
        SELECT q.order_id, q.part_id, q.quantity, sum(q.quantity) OVER (
            PARTITION BY q.part_id ORDER BY o.planned_for NULLS LAST, o.due_on, o.id) AS claimed
        FROM order_parts q JOIN orders o ON o.id = q.order_id WHERE o.status IN ('open', 'started', 'paused')
    ) c JOIN parts p ON p.id = c.part_id WHERE c.claimed > p.stock`;

export async function buy(db: Db, partId: number, quantity: number) {
    const made = await one<{ id: number }>(db, `
        INSERT INTO purchases (part_id, quantity, ordered_on, expected_on)
        SELECT id, $2, clock()::date, clock()::date + lead_days FROM parts WHERE id = $1 RETURNING id`, [partId, quantity]);
    if (!made) throw new NotFound();
    return made.id;
}

export async function receive(db: Db, purchaseId: number) {
    await db.transaction(async tx => {
        const got = await one<{ part_id: number; quantity: number }>(tx, `
            UPDATE purchases SET received_at = clock() WHERE id = $1 AND received_at IS NULL RETURNING part_id, quantity`, [purchaseId]);
        if (!got) throw new Conflict('already_received');
        await tx.query("INSERT INTO movements (part_id, quantity, reason, purchase_id) VALUES ($1, $2, 'purchase', $3)",
            [got.part_id, got.quantity, purchaseId]);
    });
}
