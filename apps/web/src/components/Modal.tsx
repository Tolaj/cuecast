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
        'm-auto max-w-[calc(100vw-32px)] rounded-[28px] bg-surface p-0 text-ink shadow-[0_32px_80px_-24px_rgb(30_15_5/0.45)] backdrop:bg-black/45 backdrop:backdrop-blur-[2px]',
        className,
      )}
    >
      {children}
    </dialog>
  );
}
