import type { State } from '../../shared/views.ts';

/** La chapa de un equipo, como la que tiene remachada en la planta. Lleva a su hoja de vida. */
export function Tag({ tag, state, title, isLink = true }: { tag: string; state?: State; title?: string; isLink?: boolean }) {
    const className = `tag ${state ?? ''}`;
    if (!isLink) return <span className={className}>{tag}</span>;
    return <a className={className} href={`#/equipment/${tag}`} title={title}>{tag}</a>;
}
