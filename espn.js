// Résultats via l'API non officielle d'ESPN (gratuite, sans clé)
const SLUGS = {
  soccer_france_ligue_one: 'fra.1', soccer_epl: 'eng.1', soccer_spain_la_liga: 'esp.1',
  soccer_italy_serie_a: 'ita.1', soccer_germany_bundesliga: 'ger.1',
};
const SKIP = new Set(['fc', 'rc', 'aj', 'ac', 'as', 'cf', 'sc', 'ssc', 'us', 'stade', 'club', 'de', 'and', '1']);
const clean = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS = { rennais: 'rennes', internazionale: 'inter', munchen: 'munich', cologne: 'koln', brestois: 'brest' };
const tokens = s => clean(s).replace('inter milan', 'inter').split(' ').filter(t => !SKIP.has(t)).map(t => ALIAS[t] ?? t);

function similarity(a, b) {
  const x = tokens(a), y = tokens(b);
  const common = x.filter(t => y.includes(t)).length;
  return common / Math.max(1, Math.min(x.length, y.length));
}

// Départage les noms voisins (Paris FC / Paris Saint-Germain)
function closeness(a, b) {
  const x = tokens(a), y = tokens(b);
  return 2 * x.filter(t => y.includes(t)).length / Math.max(1, x.length + y.length);
}

// Retrouve le match ESPN : même horaire (à 2h près) et noms d'équipes proches
function findEvent(events, match) {
  const ranked = events
    .filter(e => Math.abs(new Date(e.date) - new Date(match.commence_at)) <= 2 * 3600e3)
    .map(e => {
      const side = s => e.competitions[0].competitors.find(c => c.homeAway === s);
      const home = side('home'), away = side('away');
      const points = similarity(match.home, home.team.displayName) + similarity(match.away, away.team.displayName);
      return { e, home, away, points };
    })
    .sort((a, b) => b.points - a.points);
  const [best, second] = ranked;
  return best && best.points >= 0.5 && best.points > (second?.points ?? 0) ? best : null;
}

function findPlayer(names, wanted) {
  const w = clean(wanted);
  const exact = names.find(n => clean(n) === w);
  if (exact) return exact;
  // "Ferran Torres Garcia" = "Ferran Torres", "Joao Pedro Goncalves Neves" = "Joao Neves"
  const words = s => clean(s).split(' ');
  const inside = names.filter(n => {
    const [short, long] = [words(n), words(wanted)].sort((x, y) => x.length - y.length);
    return short.length >= 2 && short.every(t => long.includes(t));
  });
  if (inside.length === 1) return inside[0];
  const last = s => clean(s).split(' ').pop();
  const close = names.filter(n => last(n) === last(wanted) && clean(n)[0] === w[0]);
  return close.length === 1 ? close[0] : null;
}

function matchEvents(summary) {
  const squad = [], played = [], scorers = [], assists = [];
  for (const team of summary.rosters ?? []) {
    for (const p of team.roster ?? []) {
      squad.push(p.athlete.displayName);
      if (p.stats?.some(s => s.name === 'appearances' && s.value > 0)) played.push(p.athlete.displayName);
    }
  }
  for (const k of summary.keyEvents ?? []) {
    if (!k.scoringPlay || /own/i.test(`${k.type?.text} ${k.type?.type}`)) continue;
    const [scorer, assist] = (k.participants ?? []).map(p => p.athlete.displayName);
    if (scorer) scorers.push(scorer);
    if (assist) assists.push(assist);
  }
  return { squad, played, scorers, assists };
}

// true = gagné, false = perdu, null = remboursé (n'a pas joué ou introuvable)
function playerResult(ev, pick) {
  const type = pick.slice(0, 1);
  const name = findPlayer(ev.squad, pick.slice(2));
  if (!name || !ev.played.includes(name)) return null;
  const list = { B: ev.scorers, P: ev.assists, D: [...ev.scorers, ...ev.assists] }[type];
  return list.includes(name);
}

async function get(path) {
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${path}`);
  if (!res.ok) throw new Error(`ESPN ${res.status}`);
  return res.json();
}

module.exports = { similarity, closeness, SLUGS, findPlayer, findEvent, matchEvents, playerResult, get };
