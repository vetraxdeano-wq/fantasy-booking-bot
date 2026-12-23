// Tout l'affichage Discord : la direction artistique de Gamble Life est ici
const path = require('path');
const { EmbedBuilder, AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { logo } = require('./logos');

const LEAGUES = {
  soccer_france_ligue_one: { name: 'Ligue 1', icon: '🇫🇷', color: 0x1d4ed8 },
  soccer_epl: { name: 'Premier League', icon: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', color: 0x7c3aed },
  soccer_spain_la_liga: { name: 'Liga', icon: '🇪🇸', color: 0xdc2626 },
  soccer_italy_serie_a: { name: 'Serie A', icon: '🇮🇹', color: 0x059669 },
  soccer_germany_bundesliga: { name: 'Bundesliga', icon: '🇩🇪', color: 0xd97706 },
};
// Une couleur par univers : la barre à gauche dit où on est
const COLOR = { life: 0xf2c14e, sport: 0x2f6bff, casino: 0xe0355b, win: 0x2bb673, loss: 0x8b2942, night: 0x1b1033 };
const money = n => `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`;
// Le statut social, selon la fortune (seuils à ajuster selon la mise de départ)
const STATUS = [[10000, '👑 Légende'], [5000, '🏰 Magnat'], [2000, '💎 High roller'], [750, '🥂 Flambeur'],
  [250, '🎲 Débrouillard'], [50, '🥫 Galérien'], [0, '🕳️ Fauché']];
const status = n => STATUS.find(([min]) => n >= min)?.[1] ?? STATUS.at(-1)[1];
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

const when = (iso, style = 'f') => `<t:${Math.floor(new Date(iso) / 1000)}:${style}>`;
const plainDate = iso => new Date(iso).toLocaleString('fr-FR', {
  timeZone: 'Europe/Paris', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const fmt = n => Number(n).toFixed(2);
const title = m => `${logo(m.home)} **${m.home}** – **${m.away}** ${logo(m.away)}`.trim();
const pickLabel = (m, p) => ({
  1: `Victoire ${m.home}`, N: 'Match nul', 2: `Victoire ${m.away}`, O: 'Plus de 2,5 buts', U: 'Moins de 2,5 buts',
}[p] ?? `${p.slice(2)} ${{ B: 'buteur', P: 'passeur', D: 'décisif' }[p[0]]}`);

// Même règle que combo_odds dans schema.sql
const groups = legs => Object.values(Object.groupBy(legs, l => l.match_id));
const matchOdds = g => Math.max(...g.map(l => l.odds), g.reduce((t, l) => t * l.odds, 1) * 0.85 ** (g.length - 1));
const comboOdds = legs => Math.round(groups(legs).reduce((t, g) => t * matchOdds(g), 1) * 100) / 100;

const row = (...c) => new ActionRowBuilder().addComponents(c);
const button = (id, label, style = ButtonStyle.Secondary, emoji) => {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label.slice(0, 80)).setStyle(style);
  return emoji ? b.setEmoji(emoji) : b;
};
const home = () => button('home', 'Accueil', ButtonStyle.Secondary, '🏠');
const sport = () => button('sport', 'Matchs', ButtonStyle.Secondary, '📅');
const tickets = () => button('bets', 'Mes tickets', ButtonStyle.Secondary, '🧾');
const help = () => button('help', 'Aide', ButtonStyle.Secondary, '❔');
// Le ticket en préparation : vert dès qu'il contient quelque chose
const coupon = n => button('coupon', n ? `Valider mon ticket (${n})` : 'Ticket vide', n ? ButtonStyle.Success : ButtonStyle.Secondary, '🎫');
// Une "vue" remplace entièrement le message précédent, bannière comprise.
// Les tableaux sont recréés à chaque fois : discord.js les modifie à l'envoi.
const view = (embed, components = [], banner) => {
  const files = [];
  if (banner) {
    files.push(new AttachmentBuilder(path.join(__dirname, 'assets', `${banner}.png`), { name: `${banner}.png` }));
    embed.setImage(`attachment://${banner}.png`);
  }
  return { content: '', embeds: [embed], components, files, attachments: [] };
};

const parisDay = d => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const hourOf = d => new Date(d).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const dayTitle = d => {
  const gap = Math.round((Date.parse(parisDay(d)) - Date.parse(parisDay(Date.now()))) / 864e5);
  const date = new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
  if (gap <= 0) return { head: 'Matchs du jour', sub: date };
  return { head: gap === 1 ? 'Prochains matchs demain' : `Prochains matchs dans ${gap} jours`, sub: `Pas de match aujourd'hui. Rendez-vous ${date}.` };
};

// Accueil : la porte d'entrée. Sans wallet quand il est posté dans un salon.
const hub = wallet => view(new EmbedBuilder().setColor(COLOR.life)
  .setDescription((wallet ? `## ${money(wallet.total)}\n${status(wallet.total)}, ${wallet.rank}ᵉ fortune du serveur\n\n` : '')
    + '⚽ **Paris sportifs** : mise sur les vrais matchs, seuls ou en combiné.\n🎰 **Casino** : L\'Ascension, Braquage, Blackjack et machine à sous.'),
[row(button('sport', 'Paris sportifs', ButtonStyle.Primary, '⚽'), button('casino', 'Casino', ButtonStyle.Danger, '🎰'), button('fish', 'Pêche du jour', ButtonStyle.Success, '🎣')),
  row(button('profile', 'Ma fortune', ButtonStyle.Secondary, '💰'), button('top', 'Classement', ButtonStyle.Secondary, '🏆'), tickets())], 'accueil');

const casino = () => view(new EmbedBuilder().setColor(COLOR.casino).setTitle('🎰 Casino Gamble Life')
  .setDescription('Même bourse que tes paris. Mise ce que tu veux.'),
[row(button('asc', 'L\'Ascension', ButtonStyle.Success, '🗼'), button('heist', 'Braquage', ButtonStyle.Danger, '🏦'), button('slot', 'Machine à sous', ButtonStyle.Danger, '🎰'), button('bj', 'Blackjack', ButtonStyle.Danger, '🃏')),
  row(button('sport', 'Paris sportifs', ButtonStyle.Primary, '⚽'), home())], 'casino');

const rules = () => view(new EmbedBuilder().setColor(COLOR.sport).setTitle('Comment marchent les paris')
  .setDescription([
    '**1. Choisis des cotes.** Elles se rangent dans ton ticket en préparation. Rien n\'est encore joué.',
    '**2. Valide avec une mise.** Le ticket est joué et tu le retrouves dans « Mes tickets ».',
    '**3. Recommence.** Tu peux avoir **autant de tickets en cours que tu veux**.',
    '### Simple ou combiné ?',
    '**Simple** : 1 sélection sur le ticket.',
    '**Combiné** : 2 à 10 sélections sur le même ticket. Les cotes se cumulent, mais **tout doit passer**.',
    'Plusieurs sélections sur un même match : la cote de ce match est un peu réduite.',
    '-# Pour parier deux choses séparément, valide un ticket avant d\'ajouter la suivante.',
  ].join('\n')), [row(sport(), tickets(), home())]);

// matches : tous les matchs à venir, triés. On n'affiche que la première journée.
function menu(matches, count = 0) {
  const nav = row(coupon(count), tickets(), help(), home());
  if (!matches.length) return view(new EmbedBuilder().setColor(COLOR.sport).setTitle('Trêve')
    .setDescription('Aucun match coté pour le moment. Reviens bientôt !'), [nav], 'paris');
  const day = matches.filter(m => parisDay(m.commence_at) === parisDay(matches[0].commence_at));
  const { head, sub } = dayTitle(day[0].commence_at);
  const present = Object.keys(LEAGUES).filter(id => day.some(m => m.league === id));
  const blocks = present.map(id => `### ${LEAGUES[id].icon} ${LEAGUES[id].name}\n` + day.filter(m => m.league === id)
    .map(m => `\`${hourOf(m.commence_at)}\` ${title(m)}`).join('\n'));
  let text = `*${sub}*`;
  for (const block of blocks) if (text.length + block.length < 4000) text += `\n${block}`;
  const leagues = present.map(id => button(`league:${id}`, LEAGUES[id].name, ButtonStyle.Primary, LEAGUES[id].icon));
  return view(new EmbedBuilder().setColor(COLOR.sport).setTitle(head).setDescription(text)
    .setFooter({ text: `${day.length} match${day.length > 1 ? 's' : ''}. Choisis un championnat pour voir les cotes.` }),
  [row(...leagues), nav], 'paris');
}

function matchList(league, matches, count = 0) {
  const l = LEAGUES[league];
  const nav = row(sport(), coupon(count), home());
  const embed = new EmbedBuilder().setColor(l.color).setTitle(`${l.icon} ${l.name}`);
  if (!matches.length) return view(embed.setDescription('Aucun match à venir.'), [nav]);
  embed.setDescription(matches.map(m => {
    const c = p => m.odds[p] ? `\`${fmt(m.odds[p])}\`` : '`  –  `';
    return `${title(m)}\n🕒 ${when(m.commence_at)}\n**1** ${c('1')}  **N** ${c('N')}  **2** ${c('2')}`;
  }).join('\n\n').slice(0, 4000));
  const select = new StringSelectMenuBuilder().setCustomId('match').setPlaceholder('Choisir un match')
    .addOptions(matches.slice(0, 25).map(m => ({
      label: `${m.home} – ${m.away}`, description: plainDate(m.commence_at), value: m.id,
      ...(logo(m.home) && { emoji: logo(m.home) }),
    })));
  return view(embed, [row(select), nav]);
}

// Résumé du ticket en préparation, tous matchs confondus
const draft = legs => !legs.length
  ? '-# Touche une cote pour commencer un ticket.'
  : `### 🎫 Ticket pas encore joué : ${legs.length > 1 ? `combiné de ${legs.length}` : 'simple'}\n`
    + legs.map(l => `${l.match}\n╰ ${l.label} \`${fmt(l.odds)}\``).join('\n')
    + `\nCote totale **${fmt(comboOdds(legs))}**\n-# Ajoute une sélection pour ${legs.length > 1 ? 'allonger le' : 'faire un'} combiné, ou valide pour miser.`;

function matchCard(m, legs = []) {
  const chosen = legs.filter(l => l.match_id === m.id);
  const b = (p, label) => m.odds[p] && button(`pick:${m.id}:${p}`, `${label}  ${fmt(m.odds[p])}`,
    chosen.some(l => l.pick === p) ? ButtonStyle.Success : ButtonStyle.Primary);
  const rows = [
    [b('1', m.home), b('N', 'Nul'), b('2', m.away)],
    [b('O', '+2,5 buts'), b('U', '-2,5 buts')],
    [button(`players:${m.id}:B`, 'Buteurs', ButtonStyle.Secondary, '⚽'),
      button(`players:${m.id}:P`, 'Passeurs', ButtonStyle.Secondary, '🅰️'),
      button(`players:${m.id}:D`, 'Décisifs', ButtonStyle.Secondary, '⭐')],
    [button(`league:${m.league}`, 'Retour', ButtonStyle.Secondary, '↩️'), coupon(legs.length), help()],
  ].map(r => r.filter(Boolean)).filter(r => r.length).map(r => row(...r));
  return view(new EmbedBuilder().setColor(LEAGUES[m.league].color)
    .setDescription(`## ${title(m)}\n${when(m.commence_at, 'F')} (${when(m.commence_at, 'R')})\n\n${draft(legs)}`.slice(0, 4096)), rows);
}

function players(m, type, count = 0) {
  const word = { B: 'Buteurs', P: 'Passeurs', D: 'Joueurs décisifs (but ou passe)' }[type];
  const options = Object.entries(m.player_odds).filter(([p]) => p.startsWith(`${type}:`))
    .sort((a, b) => a[1] - b[1]).slice(0, 25)
    .map(([value, odds]) => ({ label: value.slice(2, 90), description: `Cote ${fmt(odds)}`, value }));
  const rows = [row(button(`card:${m.id}`, 'Retour au match', ButtonStyle.Secondary, '↩️'), coupon(count))];
  if (options.length) {
    rows.unshift(row(new StringSelectMenuBuilder().setCustomId(`player:${m.id}`)
      .setPlaceholder(`Choisir un ${{ B: 'buteur', P: 'passeur', D: 'joueur décisif' }[type]}`).addOptions(options)));
  }
  return view(new EmbedBuilder().setColor(LEAGUES[m.league].color).setTitle(word)
    .setDescription(`${title(m)}\n${options.length ? (type === 'D' ? 'Cotes estimées par le bot.' : 'Du favori à l\'outsider.') : 'Cotes pas encore disponibles, réessaie plus près du match.'}`), rows);
}

function slip(legs, balance) {
  if (!legs.length) return view(new EmbedBuilder().setColor(COLOR.sport).setTitle('🎫 Ton ticket est vide')
    .setDescription('Touche une cote sur un match pour le remplir.\nTes tickets déjà joués sont dans « Mes tickets ».'),
  [row(sport(), tickets(), help())]);
  const total = comboOdds(legs);
  const byMatch = groups(legs);
  const combo = legs.length > 1;
  const embed = new EmbedBuilder().setColor(COLOR.life)
    .setTitle(!combo ? '🎫 Ticket simple, à valider' : `🔗 Combiné de ${legs.length} sélections, à valider`)
    .setDescription(byMatch.map(g => `${g[0].match}${g.length > 1 ? ` (cote du match \`${fmt(matchOdds(g))}\`)` : ''}\n`
      + g.map(l => `╰ **${l.label}** \`${fmt(l.odds)}\``).join('\n')).join('\n\n')
      + `\n## Cote ${fmt(total)}\n`
      + (combo ? '⚠️ Une seule mise pour le tout : **chaque sélection doit passer**.\n' : '')
      + `Choisis ta mise pour jouer ce ticket.${balance === undefined ? '' : ` Tu as **${money(balance)}**.`}`);
  const remove = new StringSelectMenuBuilder().setCustomId('remove').setPlaceholder('Retirer une sélection')
    .addOptions(legs.map(l => ({ label: l.label.slice(0, 100), value: `${l.match_id}|${l.pick}` })));
  return view(embed, [
    row(...[5, 10, 25].map(s => button(`stake:${s}`, `Miser ${money(s)} (gain ${money(s * total)})`, ButtonStyle.Success)),
      button('custom', 'Autre mise', ButtonStyle.Primary, '✏️')),
    row(remove),
    row(button(`card:${legs.at(-1).match_id}`, 'Même match', ButtonStyle.Secondary, '➕'),
      button('sport', 'Autre match', ButtonStyle.Secondary, '➕'), button('clear', 'Vider', ButtonStyle.Danger), help()),
  ]);
}

const placed = (id, stake, odds, balance) => view(new EmbedBuilder().setColor(COLOR.win).setTitle(`✅ Ticket #${id} joué`)
  .setDescription(`## Gain possible ${money(stake * odds)}\nMise ${money(stake)} à la cote ${fmt(odds)}.`
    + (balance === undefined ? '' : `\nIl te reste ${money(balance)}.`)
    + '\n\n-# Tu peux préparer un autre ticket, celui-ci reste en cours.'),
[row(button('sport', 'Nouveau ticket', ButtonStyle.Primary, '➕'), tickets(), home())]);

// open : tickets en cours, done : derniers tickets terminés, draftCount : sélections pas encore jouées
function myBets(open, done, draftCount = 0) {
  const refunded = b => b.status === 'won' && Number(b.payout) <= Number(b.stake);
  const ticket = b => {
    const icon = b.status === 'pending' ? '⏳' : refunded(b) ? '↩️' : b.status === 'won' ? '✅' : '❌';
    const outcome = b.status === 'pending' ? `gain possible ${money(b.stake * b.total_odds)}`
      : refunded(b) ? 'remboursé' : b.status === 'won' ? `encaissé ${money(b.payout)}` : 'perdu';
    return `${icon} **#${b.id}** ${b.legs.length > 1 ? `Combiné de ${b.legs.length}` : 'Simple'} à ${fmt(b.total_odds)}\n`
      + `Mise ${money(b.stake)}, ${outcome}\n`
      + b.legs.map(l => `-# ${l.matches.home} - ${l.matches.away} : ${pickLabel(l.matches, l.pick)}`).join('\n');
  };
  // On ne coupe jamais un ticket en deux
  let text = draftCount ? `🎫 Tu as aussi un ticket **pas encore joué** (${plural(draftCount, 'sélection')}).\n` : '';
  let hidden = 0;
  for (const [heading, list] of [[`### En cours (${open.length})`, open], ['### Derniers résultats', done]]) {
    let head = `${heading}\n`;
    for (const b of list) {
      const next = `${head}${ticket(b)}\n`;
      if (text.length + next.length > 3950) { hidden++; continue; }
      text += next; head = '';
    }
  }
  if (hidden) text += `-# ${plural(hidden, 'ticket')} de plus non affiché${hidden > 1 ? 's' : ''}.`;
  return view(new EmbedBuilder().setColor(COLOR.sport).setTitle('🧾 Mes tickets')
    .setDescription(text || 'Aucun ticket joué pour le moment.'), [row(sport(), coupon(draftCount), home())]);
}

const GAMES = { paris: '⚽ Paris', slot: '🎰 Machine à sous', bj: '🃏 Blackjack', heist: '🏦 Braquage', asc: '🗼 Ascension' };
const signed = n => `${n >= 0 ? '+' : ''}${money(n)}`;
const percent = (w, l) => w + l ? Math.round(100 * w / (w + l)) : 0;
const bar = pct => '▰'.repeat(Math.round(pct / 10)) + '▱'.repeat(10 - Math.round(pct / 10));
// wallet : { cash, engaged, total, rank }
function profile(user, wallet, bets, stats = []) {
  const done = bets.filter(b => b.status !== 'pending');
  // Un pari remboursé (cote 1) ne compte ni comme victoire ni comme défaite
  const counted = done.filter(b => b.status === 'lost' || Number(b.payout) > Number(b.stake));
  const won = counted.filter(b => b.status === 'won');
  const sum = (list, f) => list.reduce((t, b) => t + Number(f(b)), 0);
  // Une ligne par jeu. Les paris viennent des tickets, le reste de l'historique.
  const lostBets = counted.filter(b => b.status === 'lost');
  const rows = [{ game: 'paris', played: done.length, wins: won.length, losses: lostBets.length,
    won: sum(won, b => b.payout - b.stake), lost: sum(lostBets, b => b.stake) },
  ...stats].map(r => ({ ...r, played: Number(r.played), wins: Number(r.wins), losses: Number(r.losses), won: Number(r.won), lost: Number(r.lost) }));
  const games = Object.keys(GAMES).map(id => rows.find(r => r.game === id && r.played)).filter(Boolean);
  const all = k => games.reduce((t, r) => t + r[k], 0);
  const rate = percent(all('wins'), all('losses'));
  const perGame = games.map(r => ({ name: GAMES[r.game], inline: false,
    value: `${plural(r.played, 'partie')} · ${percent(r.wins, r.losses)} % de réussite · **${signed(r.won - r.lost)}**\n-# Gagné ${money(r.won)} · Perdu ${money(r.lost)}` }));
  const peche = rows.find(r => r.game === 'peche');
  const transfer = rows.find(r => r.game === 'transfer');
  const extras = [peche && `🎣 Pêche : ${money(peche.won)}`,
    transfer && `💸 Reçu ${money(transfer.won)} · Donné ${money(transfer.lost)}`].filter(Boolean).join('\n');
  const combos = counted.filter(b => b.legs.length > 1);
  let streak = 0;
  for (const b of counted) { if (b.status !== counted[0].status) break; streak++; }
  const best = won.length ? Math.max(...won.map(b => Number(b.total_odds))) : null;
  const open = bets.length - done.length;
  const field = (name, value) => ({ name, value: String(value), inline: true });
  return view(new EmbedBuilder().setColor(COLOR.life)
    .setAuthor({ name: `La fortune de ${user.displayName ?? user.username}`, iconURL: user.displayAvatarURL() })
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setDescription(`# ${money(wallet.total)}\n**${status(wallet.total)}**, ${wallet.rank}ᵉ du serveur\n`
      + `Disponible ${money(wallet.cash)}\nEn jeu ${money(wallet.engaged)} (${plural(open, 'ticket')})\n\n`
      + `Réussite ${rate} %\n${bar(rate)}${extras ? `\n\n${extras}` : ''}`)
    .addFields(
      field('Bilan des jeux', signed(all('won') - all('lost'))),
      field('Total gagné', money(all('won'))),
      field('Total perdu', money(all('lost'))),
      field('Paris gagnés / perdus', `${won.length} / ${lostBets.length}`),
      field('Combinés gagnés', `${combos.filter(b => b.status === 'won').length} / ${combos.length}`),
      field('Plus grosse cote', best ? fmt(best) : 'Aucune'),
      field('Série en cours', streak ? `${streak} ${counted[0].status === 'won' ? 'victoire' : 'défaite'}${streak > 1 ? 's' : ''}` : 'Aucune'),
      ...perGame,
    ), [row(home(), tickets(), button('top', 'Classement', ButtonStyle.Secondary, '🏆'))]);
}

const ranking = top => view(new EmbedBuilder().setColor(COLOR.life)
  .setDescription(top.map((p, n) => `${['🥇', '🥈', '🥉'][n] ?? `\`${String(n + 1).padStart(2)}\``} <@${p.user_id}>  **${money(p.total)}**\n-# ${status(p.total)}`).join('\n')
    || 'Personne pour le moment. La première fortune est à prendre.')
  .setFooter({ text: 'Fortune = argent disponible + mises en jeu' }), [row(home(), button('profile', 'Ma fortune', ButtonStyle.Secondary, '💰'))], 'fortunes');

function result(b) {
  const refunded = b.status === 'won' && Number(b.payout) <= Number(b.stake);
  const [color, head, text] = refunded ? [COLOR.night, `↩️ Ticket #${b.id} remboursé`, `Tu récupères ${money(b.payout)}.`]
    : b.status === 'won' ? [COLOR.win, `🤑 Ticket #${b.id} gagné`, `## +${money(b.payout)}\nPour une mise de ${money(b.stake)}.`]
      : [COLOR.loss, `💸 Ticket #${b.id} perdu`, `${money(b.stake)} partent en fumée.`];
  return {
    content: `<@${b.user_id}>`,
    embeds: [new EmbedBuilder().setColor(color).setTitle(head).setDescription(text)],
    components: [row(tickets(), button('top', 'Classement', ButtonStyle.Secondary, '🏆'))],
  };
}

module.exports = { comboOdds, LEAGUES, title, pickLabel, money, hub, casino, rules, menu, matchList, matchCard, players, slip, placed, myBets, profile, ranking, result };
