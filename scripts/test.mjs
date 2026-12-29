// Vitest loads itself twice when Windows reports a lower-case drive letter (c:\ instead of C:\),
// which some terminals do. Normalise the working directory first, then run it.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const cwd = root.replace(/^[a-z]:/, (d) => d.toUpperCase());
const child = spawn(process.execPath, [path.join(cwd, 'node_modules/vitest/vitest.mjs'), 'run', ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
