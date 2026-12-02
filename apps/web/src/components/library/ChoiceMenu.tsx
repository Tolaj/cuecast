'use client';

import { CheckIcon, ChevronDownIcon, cx } from '@cuecast/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface Choice {
  key: string;
  label: string;
  checked: boolean;
  onSelect: () => void;
  icon?: ReactNode;
}

export interface ChoiceGroup {
  title: string;
  choices: Choice[];
  /** Shown in place of choices, e.g. why there are none. */
  note?: string | undefined;
}

/** A pill that says what's chosen and opens a short list to change it. */
export function ChoiceMenu({
  label,
  short,
  summary,
  groups,
  onOpen,
  icon,
  iconOnly = false,
  hideShort = false,
  buttonClassName,
}: {
  label: string;
  short: string;
  summary: string;
  groups: ChoiceGroup[];
  onOpen?: () => void;
  /** Shown before the text. */
  icon?: ReactNode;
  /** Just the icon; the words stay for screen readers. */
  iconOnly?: boolean;
  /** The short name stays for screen readers only. */
  hideShort?: boolean;
  /** Replaces the button's colours. */
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [
      ...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []),
    ];
    (items().find((i) => i.getAttribute('aria-checked') === 'true') ?? items()[0])?.focus();
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        setOpen(false);
        if (e.key === 'Escape') buttonRef.current?.focus();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLElement);
        const next = e.key === 'ArrowDown' ? i + 1 : i - 1;
        list[(next + list.length) % list.length]?.focus();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        // Named by what it shows, e.g. "Mic off"; the menu it opens carries the full name.
        title={label}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        className={cx(
          'flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-[12px]',
          buttonClassName ?? 'bg-raised hover:bg-line',
          iconOnly ? 'w-8' : 'px-3',
          open && !buttonClassName && 'bg-line',
        )}
      >
        {icon}
        {iconOnly ? (
          <span className="sr-only">
            {short} {summary}
          </span>
        ) : (
          <>
            {hideShort ? <span className="sr-only">{short} </span> : <>{short} </>}
            <span className={cx('max-w-[9rem] truncate', !hideShort && 'text-faint')}>
              {summary}
            </span>
            <ChevronDownIcon width={13} height={13} />
          </>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="on-white absolute left-0 top-full z-30 mt-2 w-max min-w-44 max-w-72 rounded-2xl border border-line bg-surface p-1.5 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.35)]"
        >
          {groups.map((group, i) => (
            <div
              key={group.title}
              role="group"
              aria-label={group.title}
              className={cx(i > 0 && 'mt-1 border-t border-line pt-1')}
            >
              <p className="px-3 pb-1 pt-1.5 text-xs text-faint" aria-hidden="true">
                {group.title}
              </p>
              {group.note && <p className="px-3 pb-2 text-[13px] text-muted">{group.note}</p>}
              {group.choices.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={c.checked}
                  onClick={() => {
                    c.onSelect();
                    setOpen(false);
                    buttonRef.current?.focus();
                  }}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-raised focus:bg-raised focus:outline-none"
                >
                  <span className="w-4 shrink-0">
                    {c.checked && <CheckIcon width={14} height={14} />}
                  </span>
                  {c.icon}
                  <span className="truncate">{c.label}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
