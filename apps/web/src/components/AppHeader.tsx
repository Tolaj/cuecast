import { Logo } from '@cuecast/ui';
import Link from 'next/link';

/** Phase 1 shows only Record. Dashboard and Settings arrive with sign-in in Phase 2. */
export function AppHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1120px] items-center gap-8 px-6">
        <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
          <Logo height={30} />
        </Link>
        <nav className="flex gap-1 text-sm" aria-label="Main">
          <Link
            href="/"
            aria-current="page"
            className="rounded-lg bg-raised px-3 py-1.5 font-medium"
          >
            Record
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function ViewerHeader() {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex h-14 max-w-[1120px] items-center px-6">
        <Link href="/" className="rounded-md text-ink" aria-label="Cuecast home">
          <Logo height={24} />
        </Link>
        <Link href="/" className="ml-auto rounded-md text-sm text-muted hover:text-ink">
          Record your own
        </Link>
      </div>
    </header>
  );
}
