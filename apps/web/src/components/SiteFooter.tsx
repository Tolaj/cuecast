import { LogoMark, LogoWordmark } from '@cuecast/ui';
import Link from 'next/link';

const REPO = 'https://github.com/Tolaj/cuecast';
const OWNER = 'https://swapniljadhav.com';

const COLUMNS: { title: string; links: { label: string; href: string }[] }[] = [
  {
    title: 'Product',
    links: [
      { label: 'Library', href: '/library' },
      { label: 'MCP server', href: '/settings#agents' },
      { label: 'Chrome extension', href: `${REPO}/tree/main/apps/extension` },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'Docs', href: `${REPO}/tree/main/apps/mcp` },
      { label: 'GitHub', href: REPO },
      { label: 'About', href: OWNER },
    ],
  },
  {
    title: 'Contact',
    links: [
      { label: 'Support', href: OWNER },
      { label: 'Issues', href: `${REPO}/issues` },
    ],
  },
];

export function SiteFooter() {
  return (
    <div className="px-3 pb-3 sm:px-6 sm:pb-6">
      <footer className="on-black overflow-hidden rounded-panel bg-bg px-6 pb-7 pt-16">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-14">
          <div className="grid gap-10 sm:grid-cols-3">
            {COLUMNS.map((c) => (
              <nav key={c.title} aria-label={c.title}>
                <h2 className="text-sm font-semibold tracking-normal">{c.title}</h2>
                <ul className="mt-5 space-y-3.5 text-sm text-muted">
                  {c.links.map((l) => (
                    <li key={l.label}>
                      <Link href={l.href} className="rounded-sm hover:text-ink">
                        {l.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          {/* The lockup scaled to the footer's width; same proportions as <Logo>. */}
          <div
            role="img"
            aria-label="Cuecast"
            className="flex w-full max-w-[760px] items-center justify-between opacity-90"
          >
            <LogoMark className="h-auto w-[31.6%]" />
            <LogoWordmark className="mt-[1%] h-auto w-[62%]" />
          </div>
          <div className="flex flex-wrap justify-between gap-x-6 gap-y-3 text-[13px] text-faint">
            <span>
              © 2026 Cuecast | created by{' '}
              <a href={OWNER} className="text-muted underline underline-offset-4 hover:text-ink">
                Swapnil Jadhav
              </a>
            </span>
            <span className="flex gap-7">
              <Link href="/privacy" className="hover:text-ink">
                Privacy Policy
              </Link>
              <Link href="/terms" className="hover:text-ink">
                Terms
              </Link>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
