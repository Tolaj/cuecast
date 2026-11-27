import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { captureSourceSchema, type RecordingSummary } from '@cuecast/protocol';
import { z } from 'zod';
import { BridgeError, type Bridge } from './bridge';
import type { CuecastConfig } from './config';
import { exportRecording } from './export';

const PICKER_WAIT_MS = 60_000;

const text = (t: string, data?: unknown): CallToolResult => ({
  content: [
    { type: 'text', text: data === undefined ? t : `${t}\n\n${JSON.stringify(data, null, 2)}` },
  ],
});

const fail = (t: string): CallToolResult => ({
  content: [{ type: 'text', text: t }],
  isError: true,
});

const ms = (n: number) => {
  const s = Math.round(n / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function summarize(r: RecordingSummary): string {
  const markers = r.markers.length
    ? `, ${r.markers.length} marker${r.markers.length === 1 ? '' : 's'}`
    : '';
  return `"${r.title}" (${ms(r.durationMs)}, ${(r.sizeBytes / 1024 / 1024).toFixed(1)} MB${markers})`;
}

export function registerTools(server: McpServer, bridge: Bridge, config: CuecastConfig): void {
  const agentName = () => server.server.getClientVersion()?.name;

  const notConnected = () =>
    fail(
      bridge.listenError
        ? `The Cuecast bridge couldn't start: ${bridge.listenError}`
        : [
            'No Cuecast tab or extension is connected, so nothing can be recorded yet.',
            `Ask the human to open ${config.webUrl} in Chrome (or the Cuecast extension), go to Settings > AI agents,`,
            `and paste this pairing code: ${config.pairingToken}`,
            'Pairing is needed once per browser. Then call cuecast_status to confirm.',
          ].join('\n'),
    );

  /** Turns bridge failures into instructions an agent can act on. */
  const explain = (e: unknown): CallToolResult => {
    if (!(e instanceof BridgeError)) return fail(`Unexpected error: ${(e as Error).message}`);
    switch (e.code) {
      case 'no-client':
      case 'disconnected':
        return notConnected();
      case 'not-recording':
        return fail('Nothing is being recorded. Call cuecast_start_recording first.');
      case 'already-recording':
        return fail(
          'A recording is already in progress. Call cuecast_stop_recording first, or keep using it.',
        );
      case 'picker-cancelled':
        return fail(
          'The human closed the screen picker without choosing anything. Ask if they want to try again.',
        );
      case 'picker-timeout':
      case 'needs-user-gesture':
        return fail(
          'The browser needs the human to choose what to share. Ask them to click "Choose what to share" in the ' +
            'Cuecast tab and pick the tab, window or screen. Then call cuecast_status to check that recording started.',
        );
      case 'not-signed-in':
        return fail(
          `Share links need a signed-in account. Ask the human to sign in at ${config.webUrl} (Sign in to share), ` +
            'then call cuecast_create_share_link again. Everything else works without an account.',
        );
      case 'not-found':
        return fail(`${e.message} Call cuecast_list_recordings to see what exists.`);
      default:
        return fail(e.message);
    }
  };

  /** Runs a tool body, giving a reconnecting tab a few seconds before reporting "not connected". */
  const withClient = async (fn: () => Promise<CallToolResult>): Promise<CallToolResult> => {
    if (!bridge.connected && !(await bridge.waitForClient(3000))) return notConnected();
    try {
      return await fn();
    } catch (e) {
      return explain(e);
    }
  };

  const recordingId = z
    .string()
    .min(1)
    .max(64)
    .describe('Id from cuecast_list_recordings or cuecast_stop_recording.');

  server.registerTool(
    'cuecast_status',
    {
      title: 'Cuecast status',
      description:
        'Check whether a Cuecast tab or extension is connected, whether it is recording, and whether the user is signed in. ' +
        'Call this first. If nothing is connected it returns the pairing code the human needs.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!bridge.connected && !(await bridge.waitForClient(1500))) return notConnected();
      try {
        const s = await bridge.request('status', {});
        const line =
          s.state === 'idle'
            ? s.awaitingPicker
              ? 'Waiting for the human to choose what to share.'
              : 'Connected and ready to record.'
            : `Recording is ${s.state} at ${ms(s.elapsedMs)} with ${s.markers} marker(s).`;
        return text(
          `${line} Client: ${s.client}. ${s.signedIn ? `Signed in as ${s.userEmail}.` : 'Not signed in (only needed for share links).'}`,
          s,
        );
      } catch (e) {
        return explain(e);
      }
    },
  );

  server.registerTool(
    'cuecast_start_recording',
    {
      title: 'Start recording',
      description:
        'Start recording the screen. The video stays on the human’s device. "tab" records one browser tab, "window" one ' +
        'app window, "screen" the whole display. The browser may show a picker that the human must answer; this tool ' +
        'waits up to 60 seconds for that. After it starts, call cuecast_add_marker before each step of a demo.',
      inputSchema: {
        source: captureSourceSchema.default('tab').describe('What to capture.'),
        audio: z.boolean().default(true).describe('Include tab or system audio.'),
        mic: z.boolean().default(false).describe('Mix in the microphone.'),
        title: z.string().trim().min(1).max(200).optional().describe('Name for the recording.'),
      },
    },
    async ({ source, audio, mic, title }) =>
      withClient(async () => {
        await server.server
          .sendLoggingMessage({
            level: 'info',
            data: 'If a screen picker appears, ask the human to choose what to share in it.',
          })
          .catch(() => {});
        const agent = agentName();
        const r = await bridge.request(
          'start',
          { source, audio, mic, ...(title ? { title } : {}), ...(agent ? { agent } : {}) },
          PICKER_WAIT_MS + 10_000,
        );
        return text(
          `Recording ${r.state}. Add markers with cuecast_add_marker and finish with cuecast_stop_recording.`,
        );
      }),
  );

  server.registerTool(
    'cuecast_add_marker',
    {
      title: 'Add marker',
      description:
        'Mark the current moment in the recording with a short label, like "Open settings". Call it right before each ' +
        'step of a demo; markers become chapters in the player.',
      inputSchema: { label: z.string().trim().min(1).max(200).describe('Short chapter name.') },
    },
    async ({ label }) =>
      withClient(async () => {
        const m = await bridge.request('addMarker', { label });
        return text(`Marker ${m.count} "${m.label}" at ${ms(m.atMs)}.`);
      }),
  );

  server.registerTool(
    'cuecast_pause',
    {
      title: 'Pause recording',
      description: 'Pause the current recording. Paused time is not recorded.',
      inputSchema: {},
    },
    async () =>
      withClient(async () => {
        const r = await bridge.request('pause', {});
        return text(`Paused at ${ms(r.elapsedMs)}.`);
      }),
  );

  server.registerTool(
    'cuecast_resume',
    { title: 'Resume recording', description: 'Resume a paused recording.', inputSchema: {} },
    async () =>
      withClient(async () => {
        const r = await bridge.request('resume', {});
        return text(`Recording again from ${ms(r.elapsedMs)}.`);
      }),
  );

  server.registerTool(
    'cuecast_stop_recording',
    {
      title: 'Stop recording',
      description:
        'Stop and save the recording on the human’s device. Returns its recordingId, duration, size and markers. ' +
        'Use cuecast_export_recording to write it to a file.',
      inputSchema: {},
    },
    async () =>
      withClient(async () => {
        const r = await bridge.request('stop', {}, 30_000);
        return text(`Saved ${summarize(r)}.`, r);
      }),
  );

  server.registerTool(
    'cuecast_list_recordings',
    {
      title: 'List recordings',
      description:
        'List recordings saved in the connected Cuecast client, newest first. Metadata only.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      withClient(async () => {
        const { recordings } = await bridge.request('list', {});
        if (!recordings.length) return text('No recordings yet.');
        return text(`${recordings.length} recording(s).`, recordings);
      }),
  );

  server.registerTool(
    'cuecast_get_recording',
    {
      title: 'Get recording',
      description: 'Get one recording’s metadata and markers.',
      inputSchema: { recordingId },
      annotations: { readOnlyHint: true },
    },
    async ({ recordingId: id }) =>
      withClient(async () => {
        const r = await bridge.request('get', { recordingId: id });
        return text(summarize(r), r);
      }),
  );

  server.registerTool(
    'cuecast_export_recording',
    {
      title: 'Export recording to a file',
      description:
        'Copy a recording from the browser to a video file on this computer. Defaults to ~/Movies/Cuecast (macOS) or ' +
        '~/Videos/Cuecast. `path` may be a file or a folder. Existing files are never overwritten. Returns the path.',
      inputSchema: {
        recordingId,
        path: z
          .string()
          .min(1)
          .max(1024)
          .optional()
          .describe('Absolute file or folder path. ~ is allowed.'),
      },
    },
    async ({ recordingId: id, path }) =>
      withClient(async () => {
        const r = await exportRecording(bridge, id, path);
        return text(`Exported to ${r.path} (${(r.sizeBytes / 1024 / 1024).toFixed(1)} MB).`, r);
      }),
  );

  server.registerTool(
    'cuecast_take_screenshot',
    {
      title: 'Take screenshot',
      description:
        'Grab a PNG of what is being recorded right now. Needs an active recording (start one with cuecast_start_recording).',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      withClient(async () => {
        const s = await bridge.request('screenshot', {}, 20_000);
        return {
          content: [
            { type: 'image', data: s.pngBase64, mimeType: 'image/png' },
            { type: 'text', text: `Screenshot ${s.width}x${s.height}.` },
          ],
        };
      }),
  );

  server.registerTool(
    'cuecast_create_share_link',
    {
      title: 'Create share link',
      description:
        'Create a link anyone can open to watch a recording. The video goes straight from the human’s browser to the ' +
        'viewer, so the link works while Cuecast is open there. Needs the human to be signed in.',
      inputSchema: { recordingId },
    },
    async ({ recordingId: id }) =>
      withClient(async () => {
        const r = await bridge.request('share', { recordingId: id }, 30_000);
        return text(`Share link: ${r.url}\nIt works while Cuecast is open in that browser.`, r);
      }),
  );

  server.registerTool(
    'cuecast_rename_recording',
    {
      title: 'Rename recording',
      description: 'Rename a recording (and its share link title, if it has one).',
      inputSchema: { recordingId, title: z.string().trim().min(1).max(200) },
    },
    async ({ recordingId: id, title }) =>
      withClient(async () => {
        const r = await bridge.request('rename', { recordingId: id, title });
        return text(`Renamed to ${summarize(r)}.`);
      }),
  );

  server.registerTool(
    'cuecast_delete_recording',
    {
      title: 'Delete recording',
      description:
        'Permanently delete a recording from the human’s device. This cannot be undone, and any share link for it ' +
        'stops working. Confirm with the human before calling this.',
      inputSchema: { recordingId },
      annotations: { destructiveHint: true },
    },
    async ({ recordingId: id }) =>
      withClient(async () => {
        await bridge.request('delete', { recordingId: id });
        return text('Deleted. This cannot be undone.');
      }),
  );
}
