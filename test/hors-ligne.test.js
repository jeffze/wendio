'use strict';
// Mode autonome (HORS_LIGNE=1) : connexion locale, adresse Wi-Fi, polices locales.

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const horsLigne = require('../hors-ligne');

test('actif seulement avec HORS_LIGNE=1, jamais en production', () => {
  assert.strictEqual(horsLigne.estActif({ HORS_LIGNE: '1' }), true);
  assert.strictEqual(horsLigne.estActif({}), false);
  assert.strictEqual(horsLigne.estActif({ HORS_LIGNE: '1', NODE_ENV: 'production' }), false);
});

test('boucle locale : seul le PC lui-même est reconnu', () => {
  for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.ok(horsLigne.estBoucleLocale(a), a);
  for (const a of ['192.168.1.20', '::ffff:192.168.1.20', '10.0.0.5', undefined]) {
    assert.ok(!horsLigne.estBoucleLocale(a), String(a));
  }
});

const ip = address => [{ address, family: 'IPv4', internal: false }];

test('adresse : préfère le Wi-Fi aux cartes virtuelles et à Tailscale', () => {
  const reseaux = {
    'vEthernet (WSL)': ip('172.20.0.1'),
    Tailscale: ip('100.70.1.2'),
    'Wi-Fi': ip('192.168.8.150'),
  };
  assert.strictEqual(horsLigne.adresseLocale(reseaux, {}), '192.168.8.150');
});

test('adresse : choix manuel, et null sans réseau', () => {
  assert.strictEqual(horsLigne.adresseLocale({}, { ADRESSE_LOCALE: '10.1.2.3' }), '10.1.2.3');
  assert.strictEqual(horsLigne.adresseLocale({}, {}), null);
});

// ── Serveur complet ──────────────────────────────────────────────────
const PORT = 3800 + (process.pid % 90);
const BASE = `http://127.0.0.1:${PORT}`;
let serveur, tmp;

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wendio-test-'));
  serveur = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, HORS_LIGNE: '1', NODE_ENV: '', PORT: String(PORT), HOST: '0.0.0.0',
      DB_PATH: path.join(tmp, 'test.db'), SUPPORT_URL: '', ADRESSE_LOCALE: '192.168.8.150',
      OUVRIR_NAVIGATEUR: '',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try { await fetch(BASE + '/login'); return; } catch (_) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('serveur non démarré');
});

test.after(async () => {
  const fini = new Promise(r => serveur.once('exit', r));
  serveur.kill();
  await fini;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('le PC ouvre les pages meneur sans connexion, mais pas l’administration', async () => {
  for (const url of ['/lobby.html', '/meneur.html', '/meneur-config.html']) {
    assert.strictEqual((await fetch(BASE + url, { redirect: 'manual' })).status, 200, url);
  }
  assert.strictEqual((await fetch(BASE + '/admin-meneurs.html', { redirect: 'manual' })).status, 403);
});

test('un autre appareil du réseau n’a pas accès aux pages meneur', async t => {
  const reelle = horsLigne.adresseLocale(os.networkInterfaces(), {});
  if (!reelle) return t.skip('aucun réseau local sur cette machine');
  const r = await fetch(`http://${reelle}:${PORT}/meneur.html`, { redirect: 'manual' });
  assert.strictEqual(r.status, 302);
});

test('page meneur : adresse Wi-Fi fournie et polices locales', async () => {
  const html = await (await fetch(BASE + '/meneur.html')).text();
  assert.ok(html.includes(`window.WENDIO_ORIGINE="http://192.168.8.150:${PORT}"`));
  assert.ok(html.includes('/fonts/polices.css'));
  assert.ok(!html.includes('fonts.googleapis.com'));
  assert.ok(!html.includes('fonts.gstatic.com'));
});

test('polices servies, et tous les fichiers cités existent', async () => {
  const r = await fetch(BASE + '/fonts/polices.css');
  assert.strictEqual(r.status, 200);
  const fichiers = [...(await r.text()).matchAll(/url\(([^)]+\.woff2)\)/g)].map(m => m[1]);
  assert.ok(fichiers.length >= 3);
  for (const f of fichiers) {
    assert.strictEqual((await fetch(BASE + '/fonts/' + f)).status, 200, f);
  }
});
