// Jeux du casino : Blackjack et machine à sous
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, AttachmentBuilder } = require('discord.js');
const { money } = require('./ui');
const braquage = require('./braquage');
const visuels = require('./visuels');
const ascension = require('./ascension');
const peche = require('./peche');
const { record } = require('./social');

const withImage = (view, buffer) => {
  view.files = [new AttachmentBuilder(buffer, { name: 'jeu.png' })];
  view.embeds[0].setImage('attachment://jeu.png');
  return view;
};

const STAKES = [1, 5, 10, 50]; // mises rapides, « Autre mise » pour le reste
const sleep = ms => new Promise(r => setTimeout(r, ms));
const btn = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const screen = (title, text, rows, color = 0xe0355b) => ({
  content: '', files: [], attachments: [],
  embeds: [new EmbedBuilder().setColor(color).setTitle(title).setDescription(text)],
  components: rows.filter(r => r.length).map(r => new ActionRowBuilder().addComponents(r)),
});
const back = () => btn('casino', '↩️ Casino');
const stakeRow = (game, prefix, cash) => cash < 1 ? [] : [...STAKES.filter(s => s <= cash)
  .map(s => btn(`${prefix}:${s}`, money(s), ButtonStyle.Primary)), btn(`${game}:other`, '✏️ Autre mise')];
const valid = (s, cash) => s >= 1 && s <= cash;

async function move(db, i, stake, payout) {
  const { data, error } = await db.rpc('casino_move',
    { p_guild: i.guildId, p_user: i.user.id, p_stake: stake, p_payout: payout });
  if (error) throw new Error(error.message);
  return Number(data);
}
const warn = (i, content) => i.followUp({ content: `⚠️ ${content}`, flags: MessageFlags.Ephemeral });

// ---------- Machine à sous ----------
// [symbole, poids sur 20, gain pour 3 identiques]
const REEL = [['🍒', 7, 3], ['🍋', 6, 4], ['🔔', 4, 10], ['⭐', 2, 30], ['💎', 1, 100]];
const draw = () => {
  let n = Math.random() * 20;
  return REEL.find(([, w]) => (n -= w) < 0)[0];
};
const multiplier = r => r[0] === r[1] && r[1] === r[2] ? REEL.find(s => s[0] === r[0])[2]
  : r.filter(s => s === '🍒').length === 2 ? 1.5 : 0;
const gauges = new Map(); // { n: tours payés, min: plus petite mise du cycle }
const spinning = new Set();
const PAYTABLE = REEL.map(([s, , x]) => `${s}${s}${s} ×${x}`).join(' · ') + ' · 🍒🍒 ×1,5';

function slotHome(key, cash) {
  const g = gauges.get(key) ?? { n: 0 };
  const rows = g.n === 9 ? [[btn('slot:free', '🎁 Tour gratuit', ButtonStyle.Success), back()]]
    : [stakeRow('slot', 'slot:spin', cash), [back()]];
  return withImage(screen('🎰 Gamble Slots', `${PAYTABLE}\n`
    + `-# 9 tours payés = 1 tour gratuit (à ta plus petite mise de la série).\nSolde : **${money(cash)}**`, rows),
  visuels.slots(['💎', '💎', '💎'], { gauge: g.n }));
}

async function spin(i, db, key, cash, choice) {
  if (spinning.has(key)) return;
  const g = gauges.get(key) ?? { n: 0, min: Infinity };
  const free = choice === 'free';
  const stake = free ? g.min : Number(choice);
  if (free ? g.n !== 9 : g.n === 9 || !valid(stake, cash)) return i.editReply(slotHome(key, cash));
  spinning.add(key);
  try {
    const r = [draw(), draw(), draw()];
    const x = multiplier(r);
    // Payé avant l'animation : une coupure ne fait rien perdre
    const balance = await move(db, i, free ? 0 : stake, Math.round(stake * x * 100) / 100);
    gauges.set(key, free ? { n: 0, min: Infinity } : { n: g.n + 1, min: Math.min(g.min, stake) });
    for (let k = 0; k < 3; k++) {
      await i.editReply(withImage(screen('🎰 Ça tourne…', `Mise : ${money(stake)}`, []),
        visuels.slots(r.map((s, n) => n < k ? s : null), { gauge: g.n, banner: k === 2 && r[0] === r[1] ? 'ET LE DERNIER…' : 'ÇA TOURNE…' })));
      await sleep(k === 2 && r[0] === r[1] ? 1500 : 600);
    }
    await record(db, i, 'slot', free ? 0 : stake, Math.round(stake * x * 100) / 100);
    const n = gauges.get(key).n;
    const next = n === 9 ? btn('slot:free', '🎁 Tour gratuit', ButtonStyle.Success)
      : valid(stake, balance) ? btn(`slot:spin:${stake}`, `🔁 Rejouer ${money(stake)}`, ButtonStyle.Success) : null;
    const gain = stake * x;
    const head = x >= 30 ? '💥 JACKPOT !' : x > 1 ? '🤑 Gagné !' : '💨 Perdu';
    await i.editReply(withImage(screen(head, `${x ? `## +${money(gain)} (×${x})` : 'Rien cette fois.'}\nSolde : **${money(balance)}**`,
      [[next, btn('slot', 'Changer la mise'), back()].filter(Boolean)], x ? 0x2bb673 : 0x8b2942),
    visuels.slots(r, { gauge: n, win: x > 1, lost: !x, banner: x ? `+${money(gain)}` : 'PERDU' })));
  } finally {
    spinning.delete(key);
  }
}

// ---------- Blackjack ----------
const games = new Map(); // parties en cours (perdues si le bot redémarre)
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'V', 'D', 'R'];
const pick = list => list[Math.floor(Math.random() * list.length)];
const card = () => ({ r: pick(RANKS), s: pick(['♠️', '♥️', '♦️', '♣️']) });
const total = hand => {
  let t = hand.reduce((sum, c) => sum + (c.r === 'A' ? 1 : Math.min(10, Number(c.r) || 10)), 0);
  if (t <= 11 && hand.some(c => c.r === 'A')) t += 10;
  return t;
};
const natural = hand => hand.length === 2 && total(hand) === 21;

const soft = hand => hand.some(c => c.r === 'A') && total(hand) - hand.reduce((s, c) => s + (c.r === 'A' ? 1 : Math.min(10, Number(c.r) || 10)), 0) === 10;

function table(g, done, result = '', rows = [], color, banner, win, lost) {
  return withImage(screen(`🃏 Blackjack · mise ${money(g.stake)}`, result || null, rows, color),
    visuels.table(g.player, g.dealer, { done, me: total(g.player), them: total(g.dealer), banner, win, lost }));
}
const live = (g, cash = 0) => {
  const tag = `${g.id}-${g.player.length}`; // ignore les doubles clics
  const buttons = [btn(`bj:hit:${tag}`, 'Tirer', ButtonStyle.Primary), btn(`bj:stand:${tag}`, 'Rester', ButtonStyle.Success)];
  if (g.player.length === 2 && cash >= g.stake) buttons.push(btn(`bj:double:${tag}`, `💥 Doubler (+${money(g.stake)})`, ButtonStyle.Danger));
  return table(g, false, '', [buttons]);
};

async function finish(i, db, key, g) {
  games.delete(key);
  const me = total(g.player);
  if (me <= 21 && !natural(g.player) && !natural(g.dealer)) while (total(g.dealer) < 17 || (total(g.dealer) === 17 && soft(g.dealer))) g.dealer.push(card());
  const d = total(g.dealer);
  let x, text;
  if (natural(g.player) || natural(g.dealer)) {
    [x, text] = natural(g.player) && natural(g.dealer) ? [1, 'Égalité'] : natural(g.player) ? [2.1, 'BLACKJACK !'] : [0, 'Blackjack du croupier'];
  } else if (me > 21) [x, text] = [0, 'Tu sautes'];
  else if (d > 21 || me > d) [x, text] = [1.9, 'Gagné'];
  else [x, text] = me === d ? [1, 'Égalité'] : [0, 'Perdu'];
  const payout = Math.round(g.stake * x * 100) / 100;
  const balance = await move(db, i, 0, payout);
  await record(db, i, 'bj', g.stake, payout);
  const base = g.base ?? g.stake;
  const again = valid(base, balance) ? [btn(`bj:start:${base}`, `🔁 Rejouer ${money(base)}`, ButtonStyle.Success)] : [];
  const net = Math.round((payout - g.stake) * 100) / 100;
  return i.editReply(table(g, true, `### ${text} : ${net > 0 ? '+' : ''}${money(net)}\nSolde : **${money(balance)}**`,
    [[...again, btn('bj', 'Changer la mise'), back()]], x > 1 ? 0x2bb673 : x === 1 ? 0x1b1033 : 0x8b2942, `${text.toUpperCase()}${net ? ` ${net > 0 ? '+' : ''}${money(net)}` : ''}`, x > 1, x === 0));
}

async function blackjack(i, db, key, cash, move_, arg) {
  const g = games.get(key);
  if (g) {
    if (!g.player) return; // distribution en cours
    if (g.busy) return;
    if (arg !== `${g.id}-${g.player.length}`) return i.editReply(live(g, cash));
    if (move_ === 'double' && g.player.length === 2 && cash >= g.stake) {
      g.busy = true;
      try {
        await move(db, i, g.stake, 0);
      } finally {
        g.busy = false;
      }
      g.base = g.stake;
      g.stake *= 2;
      g.player.push(card());
      return finish(i, db, key, g);
    }
    if (move_ === 'hit') {
      g.player.push(card());
      return total(g.player) < 21 ? i.editReply(live(g, cash)) : finish(i, db, key, g);
    }
    return finish(i, db, key, g);
  }
  const stake = Number(arg);
  if (move_ !== 'start' || !valid(stake, cash)) {
    return i.editReply(screen('🃏 Blackjack', `Approche 21 sans dépasser. Victoire payée 0,9 pour 1, blackjack 1,1 pour 1, le croupier tire sur un 17 avec As.\nSolde : **${money(cash)}**`,
      [stakeRow('bj', 'bj:start', cash), [back()]]));
  }
  games.set(key, {}); // réserve la place avant le débit
  try {
    await move(db, i, stake, 0);
  } catch (e) {
    games.delete(key);
    throw e;
  }
  const game = { id: Date.now(), stake, player: [card(), card()], dealer: [card(), card()] };
  games.set(key, game);
  return natural(game.player) || natural(game.dealer) ? finish(i, db, key, game) : i.editReply(live(game, cash - stake));
}

async function play(i, db, walletOf, game, action, arg) {
  const key = `${i.guildId}:${i.user.id}`;
  try {
    const { cash } = await walletOf(i);
    if (game === 'fish') return await peche.play({ i, db, spot: action, btn, screen });
    if (game === 'heist') return await braquage.play({ i, db, key, cash, action, arg: String(arg), move, record, btn, screen, stakeRow, valid });
    if (game === 'asc') return await ascension.play({ i, db, key, cash, action, arg: String(arg), btn, screen });
    if (game === 'bj') return await blackjack(i, db, key, cash, action, arg);
    if (action) return await spin(i, db, key, cash, action === 'free' ? 'free' : arg);
    return await i.editReply(slotHome(key, cash));
  } catch (e) {
    console.error(e);
    return warn(i, e.message === 'Solde insuffisant.' ? e.message : 'Erreur du casino, réessaie.');
  }
}

const reset = key => { games.delete(key); gauges.delete(key); braquage.reset(key); ascension.reset(key); };

module.exports = { play, reset };
