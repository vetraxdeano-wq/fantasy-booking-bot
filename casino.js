// Jeux du casino : Blackjack et machine à sous
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { money } = require('./ui');
const braquage = require('./braquage');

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
const REEL = [['🍒', 7, 4], ['🍋', 6, 6], ['🔔', 4, 12], ['⭐', 2, 45], ['💎', 1, 200]];
const draw = () => {
  let n = Math.random() * 20;
  return REEL.find(([, w]) => (n -= w) < 0)[0];
};
const multiplier = r => r[0] === r[1] && r[1] === r[2] ? REEL.find(s => s[0] === r[0])[2]
  : r.filter(s => s === '🍒').length === 2 ? 1.5 : 0;
const gauges = new Map(); // { n: tours payés, min: plus petite mise du cycle }
const spinning = new Set();
const bar = n => '🟨'.repeat(n) + '⬛'.repeat(9 - n);
const reels = r => `# ┃ ${r.join(' ┃ ')} ┃`;
const PAYTABLE = REEL.map(([s, , x]) => `${s}${s}${s} ×${x}`).join(' · ') + ' · 🍒🍒 ×1,5';

function slotHome(key, cash) {
  const g = gauges.get(key) ?? { n: 0 };
  const rows = g.n === 9 ? [[btn('slot:free', '🎁 Tour gratuit', ButtonStyle.Success), back()]]
    : [stakeRow('slot', 'slot:spin', cash), [back()]];
  return screen('🎰 Gamble Slots', `${reels(['❔', '❔', '❔'])}\n${PAYTABLE}\n\nJauge ${bar(g.n)}\n`
    + `-# 9 tours payés = 1 tour gratuit (à ta plus petite mise de la série).\nSolde : **${money(cash)}**`, rows);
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
      await i.editReply(screen('🎰 Ça tourne…', reels(r.map((s, n) => n < k ? s : '🌀')), []));
      await sleep(600);
    }
    const n = gauges.get(key).n;
    const next = n === 9 ? btn('slot:free', '🎁 Tour gratuit', ButtonStyle.Success)
      : valid(stake, balance) ? btn(`slot:spin:${stake}`, `🔁 Rejouer ${money(stake)}`, ButtonStyle.Success) : null;
    const gain = stake * x;
    const head = x >= 45 ? '💥 JACKPOT !' : x > 1 ? '🤑 Gagné !' : '💨 Perdu';
    await i.editReply(screen(head, `${reels(r)}\n${x ? `## +${money(gain)} (×${x})` : 'Rien cette fois.'}\n`
      + `Jauge ${bar(n)}\nSolde : **${money(balance)}**`,
      [[next, btn('slot', 'Changer la mise'), back()].filter(Boolean)], x ? 0x2bb673 : 0x8b2942));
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
const show = hand => hand.map(c => `\`${c.r}\`${c.s}`).join('  ');
const natural = hand => hand.length === 2 && total(hand) === 21;

function table(g, done, result = '', rows = [], color) {
  const dealer = done ? `${show(g.dealer)}  → **${total(g.dealer)}**` : `${show([g.dealer[0]])}  🂠`;
  return screen(`🃏 Blackjack · mise ${money(g.stake)}`,
    `**Croupier**\n## ${dealer}\n**Toi**\n## ${show(g.player)}  → **${total(g.player)}**\n${result}`, rows, color);
}
const live = g => {
  const tag = `${g.id}-${g.player.length}`; // ignore les doubles clics
  return table(g, false, '', [[btn(`bj:hit:${tag}`, 'Tirer', ButtonStyle.Primary), btn(`bj:stand:${tag}`, 'Rester', ButtonStyle.Success)]]);
};

async function finish(i, db, key, g) {
  games.delete(key);
  const me = total(g.player);
  if (me <= 21 && !natural(g.player) && !natural(g.dealer)) while (total(g.dealer) < 17) g.dealer.push(card());
  const d = total(g.dealer);
  let x, text;
  if (natural(g.player) || natural(g.dealer)) {
    [x, text] = natural(g.player) && natural(g.dealer) ? [1, 'Égalité'] : natural(g.player) ? [2.5, 'BLACKJACK !'] : [0, 'Blackjack du croupier'];
  } else if (me > 21) [x, text] = [0, 'Tu sautes'];
  else if (d > 21 || me > d) [x, text] = [2, 'Gagné'];
  else [x, text] = me === d ? [1, 'Égalité'] : [0, 'Perdu'];
  const balance = await move(db, i, 0, g.stake * x);
  const again = valid(g.stake, balance) ? [btn(`bj:start:${g.stake}`, `🔁 Rejouer ${money(g.stake)}`, ButtonStyle.Success)] : [];
  const net = g.stake * (x - 1);
  return i.editReply(table(g, true, `### ${text} : ${net > 0 ? '+' : ''}${money(net)}\nSolde : **${money(balance)}**`,
    [[...again, btn('bj', 'Changer la mise'), back()]], x > 1 ? 0x2bb673 : x === 1 ? 0x1b1033 : 0x8b2942));
}

async function blackjack(i, db, key, cash, move_, arg) {
  const g = games.get(key);
  if (g) {
    if (!g.player) return; // distribution en cours
    if (arg !== `${g.id}-${g.player.length}`) return i.editReply(live(g));
    if (move_ === 'hit') {
      g.player.push(card());
      return total(g.player) < 21 ? i.editReply(live(g)) : finish(i, db, key, g);
    }
    return finish(i, db, key, g);
  }
  const stake = Number(arg);
  if (move_ !== 'start' || !valid(stake, cash)) {
    return i.editReply(screen('🃏 Blackjack', `Approche 21 sans dépasser. Blackjack payé 3 pour 2, le croupier s'arrête à 17.\nSolde : **${money(cash)}**`,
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
  return natural(game.player) || natural(game.dealer) ? finish(i, db, key, game) : i.editReply(live(game));
}

async function play(i, db, walletOf, game, action, arg) {
  const key = `${i.guildId}:${i.user.id}`;
  try {
    const { cash } = await walletOf(i);
    if (game === 'heist') return await braquage.play({ i, db, key, cash, action, arg: String(arg), move, btn, screen, stakeRow, valid });
    if (game === 'bj') return await blackjack(i, db, key, cash, action, arg);
    if (action) return await spin(i, db, key, cash, action === 'free' ? 'free' : arg);
    return await i.editReply(slotHome(key, cash));
  } catch (e) {
    console.error(e);
    return warn(i, e.message === 'Solde insuffisant.' ? e.message : 'Erreur du casino, réessaie.');
  }
}

const reset = key => { games.delete(key); gauges.delete(key); braquage.reset(key); };

module.exports = { play, reset };
