'use client';

/**
 * Last resort when the root layout itself fails. It renders its own document without the app's
 * styles, so it stays plain and follows the system color scheme.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          display: 'grid',
          placeItems: 'center',
          minHeight: '100vh',
          margin: 0,
          colorScheme: 'light dark',
        }}
      >
        <title>Something went wrong · Cuecast</title>
        <main style={{ maxWidth: 480, padding: 24, textAlign: 'center' }}>
          <h1 style={{ fontSize: 22 }}>Cuecast couldn&apos;t load</h1>
          <p style={{ opacity: 0.75, fontSize: 14 }}>
            Your recordings are safe in this browser. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={retry}
            style={{ marginTop: 16, padding: '8px 16px', fontSize: 14 }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
