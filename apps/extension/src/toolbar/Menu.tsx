import { CheckIcon } from '@cuecast/ui';
import { useEffect, useRef, type KeyboardEvent } from 'react';

export interface MenuGroup {
  title: string;
  items: {
    key: string;
    label: string;
    /** Left out for an item that does something instead of being picked. */
    checked?: boolean;
    onSelect: () => void;
  }[];
}

/** A short list of choices above the toolbar. */
export function Menu({
  label,
  groups,
  onClose,
}: {
  label: string;
  groups: MenuGroup[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const items = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];

  useEffect(() => {
    const list = items();
    (list.find((i) => i.getAttribute('aria-checked') === 'true') ?? list[0])?.focus();
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') return onClose();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const list = items();
    // Inside a shadow root, the document only knows the root's host has focus.
    const root = ref.current?.getRootNode() as ShadowRoot;
    const at = list.indexOf(root.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? at + 1 : at - 1;
    list[(next + list.length) % list.length]?.focus();
  };

  return (
    <div ref={ref} className="menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
      {groups.map((group) => (
        <div key={group.title} className="group" role="group" aria-label={group.title}>
          <p className="heading" aria-hidden="true">
            {group.title}
          </p>
          {group.items.map((item) => (
            <button
              key={item.key}
              type="button"
              className="item"
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              onClick={() => {
                item.onSelect();
                onClose();
              }}
            >
              <span className="tick">{item.checked && <CheckIcon width={14} height={14} />}</span>
              <span className="text">{item.label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
