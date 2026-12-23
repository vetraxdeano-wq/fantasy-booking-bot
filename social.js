// Historique des parties et annonces publiques dans le salon
const { money } = require('./ui');

// Seuils des annonces : à ajuster selon la vie du salon
const BIG = 50;     // gain ou perte nette à partir duquel tout le monde le sait
const MULTI = 5;    // ou gain à partir de ×5 (dès 10 € de bénéfice)
const NAMES = { slot: 'à la machine à sous', bj: 'au blackjack', heist: 'au braquage', asc: 'sur l\'Ascension' };
const one = list => list[Math.floor(Math.random() * list.length)];

// Aucune mention, sauf les joueurs listés dans `ping`. Un échec d'envoi ne bloque jamais le jeu.
const announce = (i, content, ping = []) => i.channel?.send({ content, allowedMentions: { parse: [], users: ping } })
  .catch(e => console.error('Annonce', e.message));

function headline(who, game, stake, payout) {
  const net = payout - stake, where = NAMES[game];
  if (net >= BIG || (stake && payout / stake >= MULTI && net >= 10)) {
    return one([`🤑 ${who} vient de prendre **+${money(net)}** ${where} !`,
      `📈 Soirée de ${who} : **+${money(net)}** ${where}. Ça paie sa tournée ?`,
      `🔥 ${who} repart ${where.startsWith('sur') ? 'de l\'Ascension' : 'du casino'} avec **+${money(net)}**.`]);
  }
  if (-net >= BIG) {
    return one([`💸 ${who} vient de laisser **${money(-net)}** ${where}.`,
      `🪦 Minute de silence pour les **${money(-net)}** de ${who}, partis ${where}.`,
      `📉 ${who} a perdu **${money(-net)}** ${where}. Courage.`]);
  }
}

// Message court pour toutes les autres parties
function summary(who, game, stake, payout) {
  const net = Math.round((payout - stake) * 100) / 100;
  const result = net > 0 ? `gagne **+${money(net)}**` : net < 0 ? `perd **${money(-net)}**` : 'récupère sa mise';
  return `🎲 ${who} a joué ${NAMES[game]} (${stake ? `mise ${money(stake)}` : 'tour gratuit'}) et ${result}.`;
}

// quiet : le jeu a déjà fait sa propre annonce
async function record(db, i, game, stake, payout, quiet = false) {
  const { error } = await db.from('history').insert({ guild_id: i.guildId, user_id: i.user.id, game, stake, payout });
  if (error) console.error('history', error.message);
  if (quiet) return;
  const who = `<@${i.user.id}>`;
  await announce(i, headline(who, game, stake, payout) ?? summary(who, game, stake, payout));
}

module.exports = { record, announce };
