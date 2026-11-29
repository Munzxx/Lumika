// Runs `node --check` on every JavaScript file, and on the script inside the built page.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function check(file) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(`Syntax error in ${file}\n${result.stderr}`);
    return false;
  }
  return true;
}

const files = ['src', 'scripts', 'tests', 'worker']
  .map((dir) => join(root, dir))
  .filter(existsSync)
  .flatMap(walk)
  .filter((file) => /\.m?js$/.test(file));

let ok = files.every((file) => check(file));

const built = join(root, 'dist/lumika.artifact.html');
let builtChecked = false;
if (existsSync(built)) {
  const html = readFileSync(built, 'utf8');
  const start = html.lastIndexOf('<script>');
  const end = html.lastIndexOf('</script>');
  if (start === -1 || end === -1) {
    console.error('No inline script found in the built page.');
    ok = false;
  } else {
    const tmp = join(mkdtempSync(join(tmpdir(), 'lumika-')), 'bundle.cjs');
    writeFileSync(tmp, html.slice(start + '<script>'.length, end));
    ok = check(tmp) && ok;
    builtChecked = true;
  }
}

if (!ok) process.exit(1);
console.log(`Syntax OK: ${files.length} files${builtChecked ? ' and the built page' : ''}.`);
