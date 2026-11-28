import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Bridge, SERVER_VERSION } from './bridge';
import { loadConfig } from './config';
import { registerTools } from './tools';

// stdout carries the MCP protocol, so every human-readable message goes to stderr.
const log = (msg: string) => process.stderr.write(`[cuecast-mcp] ${msg}\n`);

async function pair(): Promise<void> {
  const config = await loadConfig();
  process.stderr.write(
    [
      'Pair Cuecast with this computer:',
      `  1. Open ${config.webUrl} in Chrome and go to Settings > AI agents`,
      `  2. Paste this pairing code: ${config.pairingToken}`,
      '',
      `Config: ${config.path}`,
      '',
    ].join('\n'),
  );
}

async function serve(): Promise<void> {
  const config = await loadConfig();
  const bridge = new Bridge({
    port: config.port,
    pairingToken: config.pairingToken,
    allowedOrigins: config.allowedOrigins,
    log,
  });
  await bridge.start();
  if (bridge.listening) log(`bridge listening on 127.0.0.1:${config.port}`);

  const server = new McpServer(
    { name: 'cuecast', version: SERVER_VERSION },
    {
      capabilities: { logging: {} },
      instructions:
        'Cuecast records the human’s screen locally. Call cuecast_status first. To record a demo: ' +
        'cuecast_start_recording, then cuecast_add_marker before each step, then cuecast_stop_recording and ' +
        'cuecast_export_recording. Video never leaves the human’s device unless they share a link.',
    },
  );
  registerTools(server, bridge, config);

  const shutdown = async () => {
    await bridge.close().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('close', shutdown);

  await server.connect(new StdioServerTransport());
}

const command = process.argv[2];
if (command === 'pair') {
  await pair();
} else if (command === '--help' || command === '-h') {
  process.stderr.write(
    'Usage: cuecast-mcp          Run the MCP server (stdio)\n' +
      '       cuecast-mcp pair     Show the pairing code for the Cuecast web app or extension\n\n' +
      'Env: CUECAST_BRIDGE_PORT, CUECAST_WEB_URL, CUECAST_EXTENSION_ID, CUECAST_ALLOWED_ORIGINS, CUECAST_HOME\n',
  );
} else {
  await serve();
}
