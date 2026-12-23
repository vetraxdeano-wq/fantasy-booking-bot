// Tout l'affichage Discord
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { logo } = require('./logos');

const LEAGUES = {
  soccer_france_ligue_one: { name: 'Ligue 1', icon: '🇫🇷', color: 0x1d4ed8 },
  soccer_epl: { name: 'Premier League', icon: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', color: 0x7c3aed },
  soccer_spain_la_liga: { name: 'Liga', icon: '🇪🇸', color: 0xdc2626 },
  soccer_italy_serie_a: { name: 'Serie A', icon: '🇮🇹', color: 0x059669 },
  soccer_germany_bundesliga: { name: 'Bundesliga', icon: '🇩🇪', color: 0xd97706 },
};
const GREEN = 0x16a34a, RED = 0xdc2626, DARK = 0x111827;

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
const home = () => button('home', 'Menu', ButtonStyle.Secondary, '🏠');
const coupon = n => button('coupon', n ? `Coupon (${n})` : 'Coupon', n ? ButtonStyle.Success : ButtonStyle.Secondary, '🎟️');
// Une "vue" remplace entièrement le message précédent
const view = (embed, components = []) => ({ content: '', embeds: [embed], components });

function menu(count = 0) {
  const leagues = Object.entries(LEAGUES).map(([id, l]) => button(`league:${id}`, l.name, ButtonStyle.Primary, l.icon));
  return view(new EmbedBuilder().setColor(DARK).setTitle('⚽ Paris entre potes')
    .setDescription('Choisis un championnat, un match, une cote. C\'est tout.'),
  [row(...leagues), row(coupon(count), button('bets', 'Mes paris', ButtonStyle.Secondary, '🧾'),
    button('balance', 'Solde', ButtonStyle.Secondary, '💰'), button('top', 'Classement', ButtonStyle.Secondary, '🏆'))]);
}

function matchList(league, matches, count = 0) {
  const l = LEAGUES[league];
  const embed = new EmbedBuilder().setColor(l.color).setTitle(`${l.icon} ${l.name}`);
  const nav = row(home(), coupon(count));
  if (!matches.length) return view(embed.setDescription('Aucun match dans les 14 prochains jours.'), [nav]);
  embed.setDescription(matches.map(m => {
    const c = p => m.odds[p] ? `\`${fmt(m.odds[p])}\`` : '`  –  `';
    return `${title(m)}\n${when(m.commence_at)}\n1️⃣ ${c('1')}　✖️ ${c('N')}　2️⃣ ${c('2')}`;
  }).join('\n\n'));
  const select = new StringSelectMenuBuilder().setCustomId('match').setPlaceholder('👉 Parier sur un match')
    .addOptions(matches.map(m => ({
      label: `${m.home} – ${m.away}`, description: plainDate(m.commence_at), value: m.id,
      ...(logo(m.home) && { emoji: logo(m.home) }),
    })));
  return view(embed, [row(select), nav]);
}

function matchCard(m, legs = []) {
  const count = legs.length;
  const chosen = legs.filter(l => l.match_id === m.id);
  const b = (p, label) => m.odds[p] && button(`pick:${m.id}:${p}`, `${label}  ${fmt(m.odds[p])}`,
    chosen.some(l => l.pick === p) ? ButtonStyle.Success : ButtonStyle.Primary);
  const rows = [
    [b('1', m.home), b('N', 'Nul'), b('2', m.away)],
    [b('O', '+2,5 buts'), b('U', '-2,5 buts')],
    [button(`players:${m.id}:B`, 'Buteurs', ButtonStyle.Secondary, '⚽'),
      button(`players:${m.id}:P`, 'Passeurs', ButtonStyle.Secondary, '🅰️'),
      button(`players:${m.id}:D`, 'Décisifs', ButtonStyle.Secondary, '⭐')],
    [button(`league:${m.league}`, 'Retour', ButtonStyle.Secondary, '↩️'), home(), coupon(count)],
  ].map(r => r.filter(Boolean)).filter(r => r.length).map(r => row(...r));
  return view(new EmbedBuilder().setColor(LEAGUES[m.league].color)
    .setDescription(`${title(m)}\n${when(m.commence_at, 'F')} · ${when(m.commence_at, 'R')}`
      + '\n\n*Clique plusieurs cotes pour créer un MyMatch.*'
      + (chosen.length ? `\n\n**Ta sélection**\n${chosen.map(l => `✅ ${l.label}`).join('\n')}\nCote : **${fmt(comboOdds(chosen))}**` : '')), rows);
}

function players(m, type, count = 0) {
  const word = { B: 'Buteurs', P: 'Passeurs', D: 'Joueurs décisifs (but ou passe)' }[type];
  const options = Object.entries(m.player_odds).filter(([p]) => p.startsWith(`${type}:`))
    .sort((a, b) => a[1] - b[1]).slice(0, 25)
    .map(([value, odds]) => ({ label: value.slice(2, 90), description: `Cote ${fmt(odds)}`, value }));
  const rows = [row(button(`card:${m.id}`, 'Retour au match', ButtonStyle.Secondary, '↩️'), coupon(count))];
  if (options.length) {
    rows.unshift(row(new StringSelectMenuBuilder().setCustomId(`player:${m.id}`)
      .setPlaceholder(`👉 Choisis un ${{ B: 'buteur', P: 'passeur', D: 'joueur décisif' }[type]}`).addOptions(options)));
  }
  return view(new EmbedBuilder().setColor(LEAGUES[m.league].color).setTitle(word)
    .setDescription(`${title(m)}\n${options.length ? (type === 'D' ? 'Cotes estimées par le bot.' : 'Du favori à l\'outsider.') : 'Cotes pas encore disponibles, réessaie plus près du match.'}`), rows);
}

function slip(legs) {
  if (!legs.length) return view(new EmbedBuilder().setColor(DARK).setTitle('🎟️ Coupon vide')
    .setDescription('Choisis une cote sur un match.'), [row(home())]);
  const total = comboOdds(legs);
  const byMatch = groups(legs);
  const last = legs.at(-1).match_id;
  const embed = new EmbedBuilder().setColor(GREEN)
    .setTitle(byMatch.length > 1 ? `🎟️ Combiné (${legs.length} sélections)` : legs.length > 1 ? '🎟️ MyMatch' : '🎟️ Pari simple')
    .setDescription(byMatch.map(g => `${g[0].match}${g.length > 1 ? ` · MyMatch \`${fmt(matchOdds(g))}\`` : ''}\n`
      + g.map(l => `➜ **${l.label}** \`${fmt(l.odds)}\``).join('\n')).join('\n\n'))
    .addFields({ name: 'Cote totale', value: `**${fmt(total)}**` });
  const remove = new StringSelectMenuBuilder().setCustomId('remove').setPlaceholder('🗑️ Retirer une sélection')
    .addOptions(legs.map(l => ({ label: l.label.slice(0, 100), value: `${l.match_id}|${l.pick}` })));
  return view(embed, [
    row(...[10, 50, 100].map(s => button(`stake:${s}`, `Miser ${s} → ${fmt(s * total)}`, ButtonStyle.Success)),
      button('custom', 'Autre', ButtonStyle.Primary, '✏️')),
    row(remove),
    row(button(`card:${last}`, 'Ajouter sur ce match', ButtonStyle.Secondary, '➕'), home(),
      button('clear', 'Vider', ButtonStyle.Danger)),
  ]);
}

const placed = (id, stake, odds) => view(new EmbedBuilder().setColor(GREEN).setTitle(`✅ Pari #${id} validé`)
  .addFields({ name: 'Mise', value: `${stake}`, inline: true }, { name: 'Cote', value: fmt(odds), inline: true },
    { name: 'Gain possible', value: fmt(stake * odds), inline: true }),
[row(home(), button('bets', 'Mes paris', ButtonStyle.Secondary, '🧾'))]);

function myBets(bets) {
  const icon = { pending: '⏳', won: '✅', lost: '❌' };
  const text = bets.map(b => `${icon[b.status]} **#${b.id}** · ${b.stake} à ${fmt(b.total_odds)}\n`
    + b.legs.map(l => `　${l.matches.home} – ${l.matches.away} : ${pickLabel(l.matches, l.pick)}`).join('\n')).join('\n\n');
  return view(new EmbedBuilder().setColor(DARK).setTitle('🧾 Mes derniers paris')
    .setDescription(text.slice(0, 4000) || 'Aucun pari pour le moment.'), [row(home())]);
}

const balance = amount => view(new EmbedBuilder().setColor(DARK).setTitle('💰 Solde')
  .setDescription(`**${amount}** jetons`), [row(home())]);

const ranking = top => view(new EmbedBuilder().setColor(0xeab308).setTitle('🏆 Classement')
  .setDescription(top.map((p, n) => `${['🥇', '🥈', '🥉'][n] ?? `${n + 1}.`} <@${p.user_id}> · **${p.balance}**`).join('\n')
    || 'Personne pour le moment.'), [row(home())]);

const result = b => ({
  content: `<@${b.user_id}>`,
  embeds: [new EmbedBuilder().setColor(b.status === 'won' ? GREEN : RED)
    .setTitle(b.status === 'won' ? `✅ Pari #${b.id} gagné` : `❌ Pari #${b.id} perdu`)
    .setDescription(b.status === 'won' ? `+**${b.payout}** jetons (mise ${b.stake})` : `Mise perdue : ${b.stake} jetons`)],
});

module.exports = { comboOdds, LEAGUES, title, pickLabel, menu, matchList, matchCard, players, slip, placed, myBets, balance, ranking, result };
