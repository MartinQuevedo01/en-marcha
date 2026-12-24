import type { ReactNode } from 'react';
import { useDevice } from '../device.ts';
import { withOrder } from '../router.ts';

/** Abre una orden al costado sin salir de la pantalla. */
export function OrderLink({ id, className, children }: { id: number; className?: string; children: ReactNode }) {
    const { router } = useDevice();
    return <a className={className} href={`#/${withOrder(router.path(), id)}`}>{children}</a>;
}
