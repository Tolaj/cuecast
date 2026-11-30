import { BRIDGE_DEFAULT_PORT } from '@cuecast/protocol';
import { Button } from '@cuecast/ui';
import { useState } from 'react';
import { call, type ExtState } from '../shared/messages';

/** Pairs the extension with a local AI agent. Shows nothing once paired. */
export function Pairing({ state }: { state: ExtState }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (state.bridge !== 'unpaired' && state.bridge !== 'bad-token') return null;
  return (
    <form
      className="rounded-2xl border border-line p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await call({ target: 'offscreen', type: 'bridge.pair', code, port: BRIDGE_DEFAULT_PORT });
          setError(null);
          setCode('');
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <p className="text-sm font-medium">Pair with an AI agent</p>
      <p className="mt-0.5 text-xs text-muted">
        Paste the code from{' '}
        <code className="rounded bg-raised px-1 font-mono text-[11px]">cuecast_status</code> or{' '}
        <code className="rounded bg-raised px-1 font-mono text-[11px]">npx cuecast-mcp pair</code>.
      </p>
      <div className="mt-2.5 flex gap-2">
        <label className="sr-only" htmlFor="pairing-code">
          Pairing code
        </label>
        <input
          id="pairing-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          placeholder="cc_pair_…"
          className="min-w-0 flex-1 rounded-full border border-line px-3 py-1.5 font-mono text-xs placeholder:text-faint"
        />
        <Button type="submit" variant="ink" size="sm">
          Pair
        </Button>
      </div>
      {(error || state.bridge === 'bad-token') && (
        <p role="alert" className="mt-2 text-[11px] text-danger">
          {error ?? 'The agent didn’t accept that code. Copy it again.'}
        </p>
      )}
    </form>
  );
}
