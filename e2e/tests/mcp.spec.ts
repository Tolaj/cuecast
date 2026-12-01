import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, test } from '@playwright/test';
import { CAPTURE_TARGET_TITLE } from '../playwright.config';

const here = fileURLToPath(new URL('.', import.meta.url));
const MCP_DIR = resolve(here, '../../apps/mcp');
const BRIDGE_PORT = 47850;

type ToolResult = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n');
/** Tools append pretty JSON after a blank line. */
const jsonOf = <T>(r: ToolResult): T =>
  JSON.parse(textOf(r).split('\n\n').slice(1).join('\n\n')) as T;

// Required test 6: an MCP client drives start -> add_marker -> stop -> export, and the file lands on disk.
test('an agent records a demo with markers over MCP and exports it', async ({ browser }) => {
  test.setTimeout(120_000);
  const home = await mkdtemp(join(tmpdir(), 'cuecast-e2e-home-'));
  const exportDir = await mkdtemp(join(tmpdir(), 'cuecast-e2e-export-'));

  // The real server over stdio, run from source (same code the npm package bundles).
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(MCP_DIR, 'node_modules/tsx/dist/cli.mjs'), join(MCP_DIR, 'src/cli.ts')],
    env: {
      ...(process.env as Record<string, string>),
      CUECAST_HOME: home,
      CUECAST_BRIDGE_PORT: String(BRIDGE_PORT),
      CUECAST_ALLOWED_ORIGINS: 'http://localhost:3000',
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'claude-code', version: 'e2e' });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;

  try {
    // Nothing paired yet: the agent gets the pairing code to hand to the human.
    const first = await call('cuecast_status');
    expect(first.isError).toBe(true);
    const code = textOf(first).match(/cc_pair_[A-Za-z0-9_-]+/)?.[0];
    expect(code).toBeTruthy();

    const ctx = await browser.newContext();
    const target = await ctx.newPage();
    await target.setContent(
      `<title>${CAPTURE_TARGET_TITLE}</title><body style="background:#0b0e14;color:#fff"><h1>Signup flow</h1></body>`,
    );

    // The human pastes the code in Settings.
    const app = await ctx.newPage();
    await app.goto('/settings');
    await app.getByLabel('Pairing code').fill(code!);
    await app.getByLabel('Port').fill(String(BRIDGE_PORT));
    await app.getByRole('button', { name: 'Pair this browser' }).click();
    await expect(app.getByTestId('bridge-status')).toHaveAttribute('data-status', 'connected');
    await expect(app.getByTestId('bridge-chip')).toHaveAttribute('data-status', 'connected');

    expect(textOf(await call('cuecast_status'))).toContain('Connected and ready to record');

    const started = await call('cuecast_start_recording', { source: 'tab', title: 'Agent demo' });
    expect(started.isError, textOf(started)).toBeFalsy();

    await app.waitForTimeout(800);
    expect(textOf(await call('cuecast_add_marker', { label: 'Open the signup page' }))).toContain(
      'Marker 1',
    );
    await app.waitForTimeout(800);

    const shot = await call('cuecast_take_screenshot');
    expect(shot.isError, textOf(shot)).toBeFalsy();
    const image = shot.content.find((c) => c.type === 'image');
    expect(Buffer.from(image!.data!, 'base64').subarray(1, 4).toString()).toBe('PNG');

    await call('cuecast_add_marker', { label: 'Submit the form' });
    await app.waitForTimeout(800);

    const stopped = await call('cuecast_stop_recording');
    expect(stopped.isError, textOf(stopped)).toBeFalsy();
    const rec = jsonOf<{
      recordingId: string;
      durationMs: number;
      sizeBytes: number;
      markers: { label: string }[];
    }>(stopped);
    expect(rec.markers.map((m) => m.label)).toEqual(['Open the signup page', 'Submit the form']);
    expect(rec.durationMs).toBeGreaterThan(1500);
    expect(rec.sizeBytes).toBeGreaterThan(0);

    const exported = await call('cuecast_export_recording', {
      recordingId: rec.recordingId,
      path: exportDir,
    });
    expect(exported.isError, textOf(exported)).toBeFalsy();
    const { path, sizeBytes } = jsonOf<{ path: string; sizeBytes: number }>(exported);
    expect(path.startsWith(exportDir)).toBe(true);
    expect(path).toMatch(/Agent demo\.(mp4|webm)$/);
    expect((await stat(path)).size).toBe(sizeBytes);
    expect(sizeBytes).toBe(rec.sizeBytes);

    const got = await call('cuecast_get_recording', { recordingId: rec.recordingId });
    expect(jsonOf<{ markers: unknown[] }>(got).markers).toHaveLength(2);

    // The recording is in the human's library, with both chapters.
    await app.goto('/library');
    const card = app.getByTestId('recording-card').first();
    await expect(card.getByLabel('Recording name')).toHaveValue('Agent demo');

    await ctx.close();
  } finally {
    await client.close();
  }
});
