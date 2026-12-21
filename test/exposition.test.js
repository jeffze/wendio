'use strict';
// Le serveur ne doit servir que les fichiers publics. Avant ce garde-fou,
// express.static(__dirname) exposait data/wendio.db (courriels et sessions).

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = 3900 + (process.pid % 90);
const BASE = `http://127.0.0.1:${PORT}`;

let serveur, tmp;

test.before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wendio-test-'));
  serveur = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: path.join(tmp, 'test.db'), SUPPORT_URL: '' },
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

const statut = async url => (await fetch(BASE + url, { redirect: 'manual' })).status;

for (const url of [
  '/data/wendio.db', '/data/wendio.db-wal', '/data/wendio.db-shm', '/%64ata/wendio.db',
  '/DATA/wendio.db', '/db.js', '/server.js', '/package.json', '/.env',
  '/cartes/..%2fdata/wendio.db', '/sound/..%2fdb.js',
]) {
  test(`non exposé : ${url}`, async () => {
    assert.strictEqual(await statut(url), 404);
  });
}

for (const url of [
  '/', '/login', '/joueur.html', '/i18n.js', '/data.js', '/auth-widget.js', '/qrcode.min.js',
  '/couverture.png', '/grain-mais.svg', '/sources/Loup.png', '/cartes/clan-Loup.jpg',
  '/sound/Wendat%20numbers%201.wav', '/socket.io/socket.io.js',
]) {
  test(`servi : ${url}`, async () => {
    assert.strictEqual(await statut(url), 200);
  });
}

test('page meneur protégée : redirection vers la connexion', async () => {
  assert.strictEqual(await statut('/lobby.html'), 302);
});

for (const url of ['//meneur.html', '/lobby%2Ehtml', '/Meneur.html', '/./meneur.html', '//admin-meneurs.html']) {
  test(`pas de contournement de la connexion : ${url}`, async () => {
    assert.notStrictEqual(await statut(url), 200);
  });
}
