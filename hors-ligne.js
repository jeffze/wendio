'use strict';
// Version autonome (HORS_LIGNE=1) : le PC du meneur sert de serveur, sans
// Internet. Les téléphones rejoignent par le Wi-Fi local.

const os = require('node:os');

// Jamais en production : derrière Caddy, toutes les requêtes arrivent de la
// boucle locale et passeraient pour celles du meneur.
function estActif(env = process.env) {
  return env.HORS_LIGNE === '1' && env.NODE_ENV !== 'production';
}

function estBoucleLocale(adresse) {
  return adresse === '::1' || /^(::ffff:)?127\./.test(adresse || '');
}

// Adresse du PC à donner aux téléphones, ou null sans réseau.
function adresseLocale(reseaux = os.networkInterfaces(), env = process.env) {
  if (env.ADRESSE_LOCALE) return env.ADRESSE_LOCALE;
  const virtuelle = /vethernet|virtual|vmware|vbox|wsl|docker|tailscale|zerotier|utun|^bridge/i;
  const rang = a => (/^192\.168\./.test(a) ? 0 : /^10\./.test(a) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 3);
  return Object.entries(reseaux)
    .filter(([nom]) => !virtuelle.test(nom))
    .flatMap(([, liste]) => liste)
    .filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map(i => i.address)
    .sort((a, b) => rang(a) - rang(b))[0] || null;
}

// Le PC lui-même est meneur, sans courriel. Les autres appareils ne le sont pas.
function meneurLocal(req, _res, next) {
  if (!req.user && estBoucleLocale(req.socket.remoteAddress)) {
    req.user = { id: 0, email: 'meneur@local', name: 'Meneur', role: 'meneur', tenant_id: req.tenant?.id };
  }
  next();
}

// Remplace Google Fonts par les copies locales et donne à meneur.html l'adresse
// à mettre dans les QR (« localhost » ne mène nulle part sur un téléphone).
function adapterHtml(html, port) {
  const ip = adresseLocale();
  const origine = ip ? `<script>window.WENDIO_ORIGINE=${JSON.stringify(`http://${ip}:${port}`)}</script>` : '';
  return html
    .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*rel="preconnect"[^>]*fonts\.googleapis\.com[^>]*>\s*/g, '')
    .replace(/<link[^>]*fonts\.googleapis\.com\/css2[^>]*>/g, '<link rel="stylesheet" href="/fonts/polices.css">')
    .replace('<head>', '<head>' + origine);
}

module.exports = { estActif, estBoucleLocale, adresseLocale, meneurLocal, adapterHtml };
