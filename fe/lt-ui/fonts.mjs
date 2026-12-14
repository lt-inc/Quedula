import { copyFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dir = dirname(require.resolve('@fontsource-variable/manrope'));
const fonts = ['latin','latin-ext','cyrillic','cyrillic-ext','greek'];
const subsets = require(join(dir,'unicode.json'));
const rules = fonts.map(name => {
  const file = 'manrope-'+name+'-wght-normal.woff2';
  copyFileSync(join(dir,'files',file),join('dist',file));
  return `@font-face { font-family:Manrope; font-weight:200 800; font-style:normal; font-display:swap; src:url("./${file}") format("woff2"); unicode-range:${subsets[name]}; }`;
});
copyFileSync(join(dir,'LICENSE'),'dist/Manrope-LICENSE.txt');
writeFileSync('dist/fonts.css',rules.join('\n'));
