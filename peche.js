// La Pêche du jour : une roulette quotidienne déguisée. On choisit son coin, on lance, on vend sa prise.
const { money } = require('./ui');
const { announce } = require('./social');

// [chance sur 100, prise, prix de vente] : les trois coins rapportent environ 10 € en moyenne
const SPOTS = {
  etang: { name: 'L\'étang', emoji: '🦆', hint: 'tranquille, jamais bredouille', table: [
    [25, '🥾 une vieille botte (un collectionneur la prend)', 6], [45, '🐟 un gardon', 9], [25, '🐠 une belle carpe', 12], [5, '🐊 un brochet énorme', 25]] },
  port: { name: 'Le port', emoji: '⚓', hint: 'ça dépend des jours', table: [
    [30, '🪸 un paquet d\'algues', 2], [35, '🦀 un crabe', 7], [25, '🐙 un poulpe', 15], [10, '🦞 un homard', 35]] },
  egouts: { name: 'Les égouts', emoji: '🐀', hint: 'souvent rien, parfois le pactole', table: [
    [60, '🧦 une chaussette mouillée (invendable)', 0], [25, '📱 un téléphone fissuré', 8], [13, '💍 une bague en or', 40], [2, '🧳 une mallette de billets', 150]] },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const today = () => new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const draw = table => {
  let n = Math.random() * 100;
  return table.find(([w]) => (n -= w) < 0) ?? table[0];
};

async function play({ i, db, spot, btn, screen }) {
  const day = today();
  const home = () => btn('home', '🏠 Accueil');
  const done = () => screen('🎣 Pêche du jour', 'Ta ligne est rangée pour aujourd\'hui. Reviens demain pour garder ta série !', [[home()]], 0x1b1033);
  const { data, error } = await db.from('daily').select('day').match({ guild_id: i.guildId, user_id: i.user.id }).maybeSingle();
  if (error) throw new Error(error.message);
  if (data?.day === day) return i.editReply(done());

  const s = Object.hasOwn(SPOTS, spot) ? SPOTS[spot] : null;
  if (!s) {
    return i.editReply(screen('🎣 Pêche du jour', 'Un seul lancer par jour. Où tu te poses ?\n\n'
      + Object.values(SPOTS).map(x => `${x.emoji} **${x.name}** : ${x.hint}`).join('\n')
      + '\n\n-# Reviens chaque jour : +2 € par jour d\'affilée, jusqu\'à +10 €.',
    [[...Object.entries(SPOTS).map(([id, x]) => btn(`fish:${id}`, `${x.emoji} ${x.name}`)), home()]], 0x2f6bff));
  }

  const [chance, catchName, price] = draw(s.table);
  // Encaissé avant l'animation : un double clic ou une coupure ne change rien
  const claim = await db.rpc('claim_daily', { p_guild: i.guildId, p_user: i.user.id, p_day: day, p_gain: price });
  if (claim.error) {
    if (claim.error.message.startsWith('Déjà')) return i.editReply(done());
    throw new Error(claim.error.message);
  }
  const { streak, bonus, balance } = claim.data[0];
  for (const [frame, ms] of [['🎣 〰️〰️〰️〰️〰️', 900], ['🎣 〰️〰️🫧〰️〰️', 900], ['# ❗ ÇA MORD', 700]]) {
    await i.editReply(screen(`${s.emoji} ${s.name}`, frame, []));
    await sleep(ms);
  }
  await i.editReply(screen('🎣 Ta prise', `## ${catchName}\nVendu **${money(price)}**`
    + `${bonus ? ` + ${money(bonus)} de série (${streak} jours)` : ''}\nSolde : **${money(balance)}**`,
  [[btn('casino', '🎰 Casino'), home()]], price ? 0x2bb673 : 0x8b2942));
  await announce(i, `${chance <= 13 ? '🌟 **PRISE RARE** · ' : ''}🎣 <@${i.user.id}> a sorti ${catchName} `
    + `(${s.name.toLowerCase()}) → **${money(price + Number(bonus))}**`);
}

module.exports = { play, SPOTS };
