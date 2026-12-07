// Builds www/, the web half of the StillPoint app:
//  1. Django renders the page and copies the timer, styles and bells from
//     the website (manage.py build_stillpoint_app), so the app never drifts
//     from the site.
//  2. Bootstrap and the two fonts come from node_modules, so the app looks
//     right with no connection.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, '..');
const site = resolve(app, '..');
const www = join(app, 'www');
const python = process.platform === 'win32' ? join(site, 'venv', 'Scripts', 'python.exe') : join(site, 'venv', 'bin', 'python');

execFileSync(python, ['manage.py', 'build_stillpoint_app', www], { cwd: site, stdio: 'inherit' });

const modules = join(app, 'node_modules');
copyFileSync(join(modules, 'bootstrap', 'dist', 'css', 'bootstrap.min.css'), join(www, 'vendor', 'bootstrap.min.css'));

const faces = [
  ['Inter', 'inter', '400', 'normal'], ['Inter', 'inter', '500', 'normal'],
  ['Inter', 'inter', '600', 'normal'], ['Inter', 'inter', '700', 'normal'],
  ['Playfair Display', 'playfair-display', '700', 'normal'],
  ['Playfair Display', 'playfair-display', '400', 'italic'],
  ['Playfair Display', 'playfair-display', '700', 'italic'],
];
mkdirSync(join(www, 'vendor', 'fonts'), { recursive: true });
let css = '/* Inter and Playfair Display (SIL Open Font Licence), from @fontsource, latin subset */\n';
for (const [family, pkg, weight, style] of faces) {
  const file = `${pkg}-latin-${weight}-${style}.woff2`;
  copyFileSync(join(modules, '@fontsource', pkg, 'files', file), join(www, 'vendor', 'fonts', file));
  css += `@font-face { font-family: '${family}'; font-style: ${style}; font-weight: ${weight}; font-display: swap; src: url('fonts/${file}') format('woff2'); }\n`;
}
writeFileSync(join(www, 'vendor', 'fonts.css'), css);
console.log('www/ ready: page, timer, bells, Bootstrap and fonts.');
