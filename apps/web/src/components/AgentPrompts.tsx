'use client';

import { Button } from '@cuecast/ui';
import { confirmAgentStart, declineAgentStart, useRecording } from '@/lib/recording';

/** MCP clients report technical names; show the ones people know. */
export function agentLabel(name: string | null | undefined): string {
  if (!name) return 'An AI agent';
  const known: Record<string, string> = {
    'claude-code': 'Claude Code',
    'claude-ai': 'Claude Desktop',
    'cursor-vscode': 'Cursor',
    cursor: 'Cursor',
  };
  return known[name.toLowerCase()] ?? name;
}

const SOURCE_COPY = { tab: 'a tab', window: 'a window', screen: 'your screen' } as const;

export function AgentBanner({ agent }: { agent: string }) {
  return (
    <div
      className="flex items-center gap-3 rounded-[20px] border border-line bg-surface px-5 py-4 text-sm"
      role="status"
    >
      <svg
        className="h-5 w-5 shrink-0 text-muted"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <rect x="4" y="7" width="16" height="12" rx="3" />
        <path d="M12 3v4M9 12h.01M15 12h.01" />
      </svg>
      <span>
        <span className="font-medium">{agentLabel(agent)} started this recording</span>{' '}
        <span className="text-muted">
          and may add markers as it goes. You can pause or stop it any time.
        </span>
      </span>
    </div>
  );
}

/**
 * Shown when an agent asked to record but the browser needs a human click before it will open the
 * screen picker. The click here is that gesture.
 */
export function AgentPickerPrompt() {
  const { pendingAgentStart } = useRecording();
  if (!pendingAgentStart) return null;
  return (
    <div
      role="alertdialog"
      aria-labelledby="agent-picker-title"
      className="fixed bottom-6 right-6 z-40 w-[360px] rounded-[24px] bg-surface p-6 text-ink shadow-[0_32px_80px_-24px_rgb(30_15_5/0.45)]"
    >
      <p id="agent-picker-title" className="text-sm font-semibold">
        {agentLabel(pendingAgentStart.agent)} wants to record{' '}
        {SOURCE_COPY[pendingAgentStart.source]}
      </p>
      <p className="mt-1 text-sm text-muted">
        The recording stays in this browser. Choose what to share to begin.
      </p>
      <div className="mt-4 flex gap-2">
        <Button variant="primary" onClick={() => void confirmAgentStart()}>
          Choose what to share
        </Button>
        <Button variant="ghost" onClick={declineAgentStart}>
          Not now
        </Button>
      </div>
    </div>
  );
}
