'use client';

import { cx } from '@cuecast/ui';
import { useEffect, useRef, type ReactNode } from 'react';

/** Native <dialog>: focus trapping, Escape and the backdrop come from the browser. */
export function Modal({
  onClose,
  labelledBy,
  className,
  children,
}: {
  onClose: () => void;
  labelledBy: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className={cx(
        'm-auto max-w-[calc(100vw-32px)] rounded-card border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/50',
        className,
      )}
    >
      {children}
    </dialog>
  );
}
