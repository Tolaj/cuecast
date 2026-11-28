// Runs before `npm run dev` and `npm start`: catches the setup mistakes that otherwise show up
// as confusing errors from deep inside a dev server.
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const problems = [];
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 9)) {
  problems.push(
    `Node ${process.versions.node} is too old; Cuecast needs 22.9 or newer (run: nvm use).`,
  );
}
try {
  execSync('pnpm --version', { stdio: 'ignore' });
} catch {
  problems.push('pnpm is not installed. Run: npm install -g pnpm@10, then pnpm install.');
}
if (!existsSync('node_modules')) problems.push('Dependencies are missing. Run: pnpm install.');
if (!existsSync('.env')) problems.push('No .env file. Run: cp .env.example .env, then fill it in.');

if (problems.length) {
  console.error(`\nCuecast can't start yet:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
  process.exit(1);
}
