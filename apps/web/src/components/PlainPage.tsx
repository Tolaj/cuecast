import type { ReactNode } from 'react';
import { SiteFooter } from './SiteFooter';
import { Hero, ViewerHeader } from './SiteHeader';

/** Pages without app features (privacy, terms, errors): black title block, content, footer. */
export function PlainPage({
  title,
  intro,
  children,
}: {
  title: ReactNode;
  intro?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <Hero header={<ViewerHeader />}>
        <div id="main" tabIndex={-1} className="pb-4 pt-10 outline-none">
          <h1 className="text-[clamp(36px,5vw,64px)] font-bold leading-[1.02] tracking-[-0.055em]">
            {title}
          </h1>
          {intro && (
            <div className="mt-4 max-w-2xl text-lg leading-relaxed text-muted">{intro}</div>
          )}
        </div>
      </Hero>
      <main className="mx-auto max-w-[1248px] px-6 py-12">
        <div className="max-w-[780px]">{children}</div>
      </main>
      <SiteFooter />
    </>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line py-8 first:pt-0 last:border-b-0">
      <h2 className="text-xl font-bold">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-muted">{children}</div>
    </section>
  );
}

export function List({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5 marker:text-faint">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );
}
