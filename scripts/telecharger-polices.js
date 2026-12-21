'use strict';
// Copie locale des polices Google (licence OFL) pour la version autonome.
// Usage : node scripts/telecharger-polices.js  (à relancer si les polices changent)

const fs = require('node:fs');
const path = require('node:path');

const DOSSIER = path.join(__dirname, '..', 'fonts');
const CSS_URL = 'https://fonts.googleapis.com/css2'
  + '?family=Cinzel:wght@400;500;600;700;900'
  + '&family=Cormorant+Garamond:ital,wght@0,300;0,400;1,300;1,400'
  + '&family=Inter:wght@400;500;600;700'
  + '&display=swap';
// Sans User-Agent de navigateur récent, Google renvoie du TTF non découpé.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function lire(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

async function main() {
  fs.mkdirSync(DOSSIER, { recursive: true });
  const css = (await lire(CSS_URL)).toString('utf8');
  const noms = new Map(); // url → nom local (les polices variables se partagent un fichier)
  const blocs = [];
  // Sous-ensembles latins seulement (français, anglais, wendat).
  for (const [, sous, bloc] of css.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face \{[^}]+\})/g)) {
    if (sous !== 'latin' && sous !== 'latin-ext') continue;
    const url = bloc.match(/url\((https:[^)]+)\)/)[1];
    if (!noms.has(url)) {
      const famille = bloc.match(/font-family: '([^']+)'/)[1].replace(/ /g, '-').toLowerCase();
      const style = bloc.match(/font-style: (\w+)/)[1];
      noms.set(url, `${famille}-${style}-${sous}-${noms.size}.woff2`);
      fs.writeFileSync(path.join(DOSSIER, noms.get(url)), await lire(url));
    }
    blocs.push(bloc.replace(url, noms.get(url)));
  }
  fs.writeFileSync(path.join(DOSSIER, 'polices.css'), blocs.join('\n') + '\n');
  for (const f of ['cinzel', 'cormorantgaramond', 'inter']) {
    const lic = await lire(`https://raw.githubusercontent.com/google/fonts/main/ofl/${f}/OFL.txt`);
    fs.writeFileSync(path.join(DOSSIER, `OFL-${f}.txt`), lic);
  }
  console.log(`${noms.size} fichiers de polices dans ${DOSSIER}`);
}

main().catch(e => { console.error(e.message); process.exit(1); });
