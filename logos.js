// Logos des clubs : pris chez ESPN, envoyés à Discord comme emojis du bot
const espn = require('./espn');
const byTeam = new Map(); // nom ESPN -> "<:t123:456>"

async function loadLogos(bot, matches) {
  const emojis = await bot.application.emojis.fetch();
  const days = new Set(matches.map(m => `${espn.SLUGS[m.league]}|${m.commence_at.slice(0, 10).replaceAll('-', '')}`));
  for (const key of days) {
    const [slug, day] = key.split('|');
    try {
      const board = await espn.get(`${slug}/scoreboard?dates=${day}`);
      for (const { team } of (board.events ?? []).flatMap(e => e.competitions[0].competitors)) {
        if (byTeam.has(team.displayName) || !team.logo) continue;
        const name = `t${team.id}`;
        let emoji = emojis.find(e => e.name === name);
        if (!emoji) {
          const small = `https://a.espncdn.com/combiner/i?img=${new URL(team.logo).pathname}&w=128&h=128`;
          emoji = await bot.application.emojis.create({ name, attachment: small });
        }
        byTeam.set(team.displayName, emoji.toString());
      }
    } catch (e) {
      console.error('Logos', key, e.message);
    }
  }
}

function logo(teamName) {
  const [best, second] = [...byTeam]
    .map(([name, emoji]) => ({ emoji, points: espn.similarity(teamName, name) }))
    .sort((a, b) => b.points - a.points);
  return best && best.points >= 0.5 && best.points > (second?.points ?? 0) ? best.emoji : '';
}

module.exports = { loadLogos, logo };
