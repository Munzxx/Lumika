// Bundles src/ into two self-contained files in dist/:
//   dist/index.html            full HTML document, for any static host
//   dist/lumika.artifact.html  page fragment, for publishing as a Claude artifact
//   dist/vault-lab/index.html  separate test page for the encrypted vault (not part of the app)
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFile(join(root, path), 'utf8');
const pkg = JSON.parse(await read('package.json'));

// Order matters: later files may override earlier ones.
const STYLE_FILES = ['tokens', 'base', 'layout', 'components', 'bank', 'dashboard', 'reports', 'invoice', 'gate'].map((name) => `src/styles/${name}.css`);

// The fonts are part of the file, so no request goes to Google Fonts and the page works offline. Latin subset only,
// which covers Dutch. All three families are licensed under the SIL Open Font License.
const FONTS = [
  { family: 'Familjen Grotesk', weight: '400 700', file: '@fontsource-variable/familjen-grotesk/files/familjen-grotesk-latin-wght-normal.woff2' },
  { family: 'Public Sans', weight: '100 900', file: '@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2' },
  { family: 'DM Mono', weight: '400', file: '@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2' },
  { family: 'DM Mono', weight: '500', file: '@fontsource/dm-mono/files/dm-mono-latin-500-normal.woff2' },
];

async function fontFaces() {
  const faces = await Promise.all(
    FONTS.map(async ({ family, weight, file }) => {
      const data = (await readFile(join(root, 'node_modules', file))).toString('base64');
      return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${data}) format('woff2')}`;
    }),
  );
  return faces.join('\n');
}

const bundle = await build({
  entryPoints: [join(root, 'src/js/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  write: false,
  legalComments: 'none',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  logLevel: 'warning',
});

// A literal "</script" inside the bundle would end the inline script early.
const script = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const styles = [await fontFaces(), ...(await Promise.all(STYLE_FILES.map(read)))].join('\n');
const template = await read('src/index.html');

const fragment = template
  .replace('/* @styles */', () => styles)
  .replace('/* @script */', () => script)
  .replaceAll('@version@', pkg.version);

// The standalone page only talks to Google (sign-in, the user's own Drive and sending mail through Gmail), to the user's own Worker
// and to Moneybird (reading, when the person loads an administration).
// Everything else is refused by the browser, so a mistake or a bad dependency cannot send data anywhere else.
// The script is allowed by its hash, not by 'unsafe-inline'. Inline styles stay allowed: the markup uses style attributes.
const inlineScript = /<script>([\s\S]*)<\/script>/.exec(fragment)?.[1];
if (inlineScript === undefined) throw new Error('No inline script found to hash for the Content-Security-Policy.');
const scriptHash = createHash('sha256').update(inlineScript).digest('base64');
const csp = [
  "default-src 'none'",
  `script-src 'sha256-${scriptHash}' https://accounts.google.com/gsi/client`,
  "style-src 'unsafe-inline' https://accounts.google.com/gsi/style",
  'font-src data:',
  "img-src 'self' data: blob:",
  'connect-src https://www.googleapis.com https://gmail.googleapis.com https://accounts.google.com/gsi/ https://*.workers.dev https://moneybird.com https://script.google.com https://script.googleusercontent.com',
  'frame-src https://accounts.google.com/gsi/',
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

const standalone = `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}</style>
${fragment}
</body>
</html>
`;

await mkdir(join(root, 'dist'), { recursive: true });
await writeFile(join(root, 'dist/lumika.artifact.html'), fragment);
await writeFile(join(root, 'dist/index.html'), standalone);
console.log(`Built Lumika v${pkg.version}: ${(standalone.length / 1024).toFixed(0)} kB`);

// The vault test page: its own small bundle, hosted on its own so Google sign-in can be tried for real.
const lab = await build({
  entryPoints: [join(root, 'src/lab/vault-lab.js')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  write: false,
  legalComments: 'none',
  logLevel: 'warning',
});
const labScript = lab.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const labPage = (await read('src/lab/vault-lab.html')).replace('/* @script */', () => labScript).replaceAll('@version@', pkg.version);
await mkdir(join(root, 'dist/vault-lab'), { recursive: true });
await writeFile(join(root, 'dist/vault-lab/index.html'), labPage);
console.log(`Built vault test page: ${(labPage.length / 1024).toFixed(0)} kB`);
