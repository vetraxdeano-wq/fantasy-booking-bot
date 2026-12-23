// Le Braquage : 9 coffres, le butin monte, l'alarme aussi
const path = require('path');
const { AttachmentBuilder, ButtonStyle } = require('discord.js');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
const { money } = require('./ui');
// Police embarquée : l'hébergeur n'en a pas forcément
GlobalFonts.registerFromPath(path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf', 'DejaVuSans-Bold.ttf'), 'GL');

const RISKS = [0.15, 0.2, 0.25, 0.3, 0.35, 0.45, 0.55, 0.65, 0.75];
// multiplicateur = 0,86 / chance d'arriver jusque-là : aucune stratégie n'est gagnante
let p = 1;
const MULTS = RISKS.map(r => Math.floor(86 / (p *= 1 - r)) / 100);
const gain = (g, n) => Math.floor(g.stake * MULTS[n - 1] * 100) / 100;
const games = new Map();
const sleep = ms => new Promise(r => setTimeout(r, ms));

function draw(opened, lost) {
  const c = createCanvas(600, 420), x = c.getContext('2d');
  const box = (px, py, w, h, color) => { x.fillStyle = color; x.beginPath(); x.roundRect(px, py, w, h, 12); x.fill(); };
  const text = (t, px, py, size, color = '#fff') => {
    x.fillStyle = color; x.font = `${size}px GL`; x.textAlign = 'center'; x.fillText(t, px, py);
  };
  box(0, 0, 600, 420, lost ? '#3b0d14' : '#15121f');
  RISKS.forEach((risk, n) => {
    const px = 20 + (n % 3) * 190, py = 20 + Math.floor(n / 3) * 115;
    const open = n < opened, boom = lost && n === opened, next = !lost && n === opened;
    box(px, py, 180, 105, boom ? '#da373c' : open ? '#1f8a4c' : '#343044');
    if (next) { x.strokeStyle = '#f2c14e'; x.lineWidth = 5; x.strokeRect(px + 3, py + 3, 174, 99); }
    text(boom ? 'ALARME !' : `×${MULTS[n].toLocaleString('fr-FR')}`, px + 90, py + 55, 30, open || boom ? '#fff' : '#f2c14e');
    text(open ? 'OUVERT' : `risque ${Math.round(risk * 100)} %`, px + 90, py + 88, 16, '#d5d2e0');
  });
  const danger = RISKS[Math.min(opened, 8)];
  box(20, 375, 560, 26, '#343044');
  box(20, 375, 560 * danger, 26, '#da373c');
  text(opened < 9 ? `ALARME AU PROCHAIN COFFRE : ${Math.round(danger * 100)} %` : 'SALLE VIDÉE !', 300, 394, 15);
  return c.toBuffer('image/png');
}

// Ajoute l'image de la salle à un écran
function withRoom(view, opened, lost) {
  view.files = [new AttachmentBuilder(draw(opened, lost), { name: 'coffres.png' })];
  view.embeds[0].setImage('attachment://coffres.png');
  return view;
}

async function play({ i, db, key, cash, action, arg, move, record, btn, screen, stakeRow, valid }) {
  const back = () => btn('casino', '↩️ Casino');
  const live = g => {
    const tag = `${g.id}-${g.n}`; // ignore les doubles clics
    const buttons = [btn(`heist:open:${tag}`, `🔓 Ouvrir le coffre ${g.n + 1}`, ButtonStyle.Danger)];
    if (g.n) buttons.push(btn(`heist:flee:${tag}`, `🏃 Fuir avec ${money(gain(g, g.n))}`, ButtonStyle.Success));
    return withRoom(screen(`🏦 Braquage · mise ${money(g.stake)}`,
      `${g.n ? `## Butin : ${money(gain(g, g.n))}` : 'Tu es dans la salle des coffres.'}\nProchain coffre : **${money(gain(g, g.n + 1))}** ou plus rien.`, [buttons]), g.n);
  };
  const end = async (g, lost) => {
    games.delete(key);
    const won = lost ? 0 : gain(g, g.n);
    const balance = await move(db, i, 0, won);
    await record(db, i, 'heist', g.stake, won);
    const again = valid(g.stake, balance) ? [btn(`heist:start:${g.stake}`, `🔁 Rejouer ${money(g.stake)}`, ButtonStyle.Success)] : [];
    const title = lost ? '🚨 ARRÊTÉ !' : g.n === 9 ? '👑 CASSE DU SIÈCLE !' : '💰 Évasion réussie';
    const detail = lost ? `Le butin s'envole, et ta mise de ${money(g.stake)} avec.`
      : `## +${money(won)}\nLe coffre suivant ${g.n === 9 ? "n'existe pas : tu as tout pris." : `montait à ${money(gain(g, g.n + 1))}.`}`;
    return i.editReply(withRoom(screen(title, `${detail}\nSolde : **${money(balance)}**`,
      [[...again, btn('heist', 'Changer la mise'), back()]], lost ? 0x8b2942 : 0x2bb673), g.n, lost));
  };

  const g = games.get(key);
  if (g) {
    if (g.busy) return;
    if (arg !== `${g.id}-${g.n}`) return i.editReply(live(g));
    if (action === 'flee' && g.n) return end(g, false);
    g.busy = true;
    try {
      await i.editReply(screen('🔓 La serrure tourne…', '# 🤫 . . .', []));
      await sleep(1200);
      if (Math.random() < RISKS[g.n]) return await end(g, true);
      g.n++;
      return g.n === 9 ? await end(g, false) : await i.editReply(live(g));
    } finally {
      g.busy = false;
    }
  }
  const stake = arg === 'all' ? Math.floor(cash * 100) / 100 : Number(arg);
  if (action !== 'start' || !valid(stake, cash)) {
    const stakes = stakeRow('heist', 'heist:start', cash);
    const allIn = cash >= 1 ? [btn('heist:start:all', `🔥 Tapis (${money(cash)})`, ButtonStyle.Danger)] : [];
    return i.editReply(withRoom(screen('🏦 Le Braquage',
      `Ouvre les coffres un par un. Fuis quand tu veux… avant l'alarme.\nJusqu'à **×${MULTS[8].toLocaleString('fr-FR')}**. Solde : **${money(cash)}**`,
      [stakes, [...allIn, back()]]), 0));
  }
  games.set(key, { busy: true }); // réserve la place avant le débit
  try {
    await move(db, i, stake, 0);
  } catch (e) {
    games.delete(key);
    throw e;
  }
  const game = { id: Date.now(), stake, n: 0 };
  games.set(key, game);
  return i.editReply(live(game));
}

module.exports = { play, reset: key => games.delete(key), draw, MULTS };
