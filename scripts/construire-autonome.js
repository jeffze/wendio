'use strict';
// Construit les paquets de la version autonome (Node inclus).
// Usage : node scripts/construire-autonome.js
// Part des fichiers suivis par git : .env, data/ et Manual/ n'y entrent jamais.

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync, execSync } = require('node:child_process');

const RACINE = path.join(__dirname, '..');
// Hors du dépôt : sinon le déploiement enverrait les paquets en production.
const DIST = path.join(RACINE, '..', '_sources', 'Wendio', 'autonome');
const CACHE = path.join(DIST, 'cache');
const NODE_URL = 'https://nodejs.org/dist/latest-v24.x/';
const HORS_PAQUET = /^(test|deploy|docs|scripts)\/|^(CLAUDE\.md|\.gitignore)$/;

const LANCEUR_WINDOWS = [
  '@echo off',
  'title WENDIO - ne pas fermer pendant la partie',
  'cd /d "%~dp0app"',
  'set HORS_LIGNE=1',
  'set OUVRIR_NAVIGATEUR=1',
  '"%~dp0node\\node.exe" server.js',
  'pause',
  '',
].join('\r\n');

const LANCEUR_MAC = [
  '#!/bin/bash',
  'ICI="$(cd "$(dirname "$0")" && pwd)"',
  'ARCH=x64; [ "$(uname -m)" = "arm64" ] && ARCH=arm64',
  'cd "$ICI/app" || exit 1',
  'HORS_LIGNE=1 OUVRIR_NAVIGATEUR=1 "$ICI/node/$ARCH/node" server.js',
  'read -r -p "Appuie sur Entrée pour fermer."',
  '',
].join('\n');

async function telecharger(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

// Télécharge (ou reprend du cache) un fichier Node et vérifie son empreinte.
async function fichierNode(nom, sommes) {
  const attendu = sommes.get(nom);
  if (!attendu) throw new Error(`absent de SHASUMS256.txt : ${nom}`);
  const local = path.join(CACHE, attendu.slice(0, 12) + '-' + path.basename(nom));
  const valide = b => crypto.createHash('sha256').update(b).digest('hex') === attendu;
  if (fs.existsSync(local) && valide(fs.readFileSync(local))) return fs.readFileSync(local);
  console.log('téléchargement', nom);
  const contenu = await telecharger(NODE_URL + nom);
  if (!valide(contenu)) throw new Error(`empreinte invalide : ${nom}`);
  fs.writeFileSync(local, contenu);
  return contenu;
}

// Extrait un seul fichier d'une archive .tar.gz.
function extraireDuTar(targz, fin) {
  const tar = zlib.gunzipSync(targz);
  for (let i = 0; i + 512 <= tar.length;) {
    const nom = tar.toString('utf8', i, i + 100).replace(/\0.*$/s, '');
    const taille = parseInt(tar.toString('ascii', i + 124, i + 136), 8) || 0;
    if (nom.endsWith(fin)) return tar.subarray(i + 512, i + 512 + taille);
    i += 512 + Math.ceil(taille / 512) * 512;
  }
  throw new Error(`introuvable dans l'archive : ${fin}`);
}

function lister(dossier, base = dossier) {
  return fs.readdirSync(dossier, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dossier, e.name);
    return e.isDirectory() ? lister(p, base) : [path.relative(base, p).split(path.sep).join('/')];
  });
}

// .tar.gz écrit ici parce que Windows n'a pas de bit d'exécution à préserver :
// sans lui, le Mac refuse de lancer le fichier .command et Node.
function ecrireTarGz(dossier, prefixe, destination, executables) {
  const blocs = [];
  for (const rel of lister(dossier)) {
    let nom = `${prefixe}/${rel}`, debut = '';
    if (Buffer.byteLength(nom) > 100) {
      const coupe = nom.indexOf('/', nom.length - 101);
      if (coupe < 0 || coupe > 155) throw new Error(`chemin trop long : ${nom}`);
      [debut, nom] = [nom.slice(0, coupe), nom.slice(coupe + 1)];
    }
    const contenu = fs.readFileSync(path.join(dossier, rel));
    const h = Buffer.alloc(512);
    const octal = (v, pos, long) => h.write(v.toString(8).padStart(long - 1, '0'), pos);
    h.write(nom, 0);
    octal(executables.includes(rel) ? 0o755 : 0o644, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(contenu.length, 124, 12);
    octal(Math.floor(Date.now() / 1000), 136, 12);
    h.fill(' ', 148, 156);
    h.write('0', 156);
    h.write('ustar\u000000', 257);
    h.write(debut, 345);
    octal(h.reduce((s, o) => s + o, 0), 148, 7);
    blocs.push(h, contenu, Buffer.alloc((512 - (contenu.length % 512)) % 512));
  }
  blocs.push(Buffer.alloc(1024));
  fs.writeFileSync(destination, zlib.gzipSync(Buffer.concat(blocs)));
}

function ecrireZip(dossier, destination) {
  const parent = path.dirname(dossier);
  const nom = path.basename(dossier);
  fs.rmSync(destination, { force: true });
  if (process.platform === 'win32') {
    // tar de Windows (bsdtar) : -a choisit le format zip d'après l'extension.
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
    execFileSync(tar, ['-a', '-cf', destination, nom], { cwd: parent });
  } else {
    execFileSync('zip', ['-qr', destination, nom], { cwd: parent });
  }
}

function preparer(plateforme) {
  const dossier = path.join(DIST, plateforme, 'Wendio');
  fs.rmSync(path.dirname(dossier), { recursive: true, force: true });
  const app = path.join(dossier, 'app');
  const suivis = execFileSync('git', ['ls-files', '-z'], { cwd: RACINE, encoding: 'utf8' })
    .split('\0').filter(f => f && !HORS_PAQUET.test(f));
  for (const f of suivis) {
    // Le code demande « sound/ » : sur un disque sensible à la casse, « Sound/ » casserait.
    const cible = path.join(app, f.replace(/^Sound\//, 'sound/'));
    fs.mkdirSync(path.dirname(cible), { recursive: true });
    fs.copyFileSync(path.join(RACINE, f), cible);
  }
  execSync('npm ci --omit=dev --no-audit --no-fund', { cwd: app, stdio: 'inherit' });
  fs.copyFileSync(path.join(__dirname, 'autonome', 'LISEZMOI.html'), path.join(dossier, 'LISEZMOI.html'));
  return dossier;
}

function poser(fichier, contenu) {
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(fichier, contenu);
}

async function main() {
  fs.mkdirSync(CACHE, { recursive: true });
  const sommes = new Map((await telecharger(NODE_URL + 'SHASUMS256.txt')).toString()
    .trim().split('\n').map(l => l.split(/\s+/).reverse()));
  const trouver = fin => {
    const nom = [...sommes.keys()].find(n => n.endsWith(fin));
    if (!nom) throw new Error(`aucun fichier Node pour ${fin}`);
    return nom;
  };

  const win = preparer('windows');
  poser(path.join(win, 'node', 'node.exe'), await fichierNode('win-x64/node.exe', sommes));
  poser(path.join(win, 'Demarrer-Wendio.cmd'), LANCEUR_WINDOWS);
  ecrireZip(win, path.join(DIST, 'Wendio-Windows.zip'));

  const mac = preparer('mac');
  const executables = ['Demarrer-Wendio.command'];
  for (const arch of ['arm64', 'x64']) {
    const archive = await fichierNode(trouver(`-darwin-${arch}.tar.gz`), sommes);
    poser(path.join(mac, 'node', arch, 'node'), extraireDuTar(archive, '/bin/node'));
    executables.push(`node/${arch}/node`);
  }
  poser(path.join(mac, 'Demarrer-Wendio.command'), LANCEUR_MAC);
  ecrireTarGz(mac, 'Wendio', path.join(DIST, 'Wendio-Mac.tar.gz'), executables);

  for (const f of ['Wendio-Windows.zip', 'Wendio-Mac.tar.gz']) {
    console.log(`${path.join(DIST, f)} : ${Math.round(fs.statSync(path.join(DIST, f)).size / 1e6)} Mo`);
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });
