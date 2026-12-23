// Logos des clubs : pris chez ESPN, envoyés à Discord comme emojis du bot
const espn = require('./espn');
const byTeam = new Map(); // nom ESPN -> "<:t123:456>"

// Charge les logos de TOUS les clubs des 5 championnats (pas seulement ceux du jour)
async function loadLogos(bot) {
  const emojis = await bot.application.emojis.fetch();
  for (const slug of Object.values(espn.SLUGS)) {
    try {
      const data = await espn.get(`${slug}/teams`);
      for (const { team } of data.sports[0].leagues[0].teams) {
        const href = team.logos?.[0]?.href;
        if (byTeam.has(team.displayName) || !href) continue;
        try {
          const name = `t${team.id}`;
          let emoji = emojis.find(e => e.name === name);
          if (!emoji) {
            const small = `https://a.espncdn.com/combiner/i?img=${new URL(href).pathname}&w=128&h=128`;
            emoji = await bot.application.emojis.create({ name, attachment: small });
          }
          byTeam.set(team.displayName, emoji.toString());
        } catch (e) {
          console.error('Logo', team.displayName, e.message);
        }
      }
    } catch (e) {
      console.error('Logos', slug, e.message);
    }
  }
  console.log('Logos chargés :', byTeam.size);
}

function logo(teamName) {
  const [best, second] = [...byTeam]
    .map(([name, emoji]) => ({ emoji, points: espn.similarity(teamName, name), exact: espn.closeness(teamName, name) }))
    .sort((a, b) => b.points - a.points || b.exact - a.exact);
  return best && best.points >= 0.5 && (best.points > (second?.points ?? 0) || best.exact > (second?.exact ?? 0)) ? best.emoji : '';
}

module.exports = { loadLogos, logo };
