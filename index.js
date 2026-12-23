require('dotenv').config();
const {
  Client, GatewayIntentBits, Events, ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  SlashCommandBuilder, MessageFlags, PermissionFlagsBits, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { createClient } = require('@supabase/supabase-js');
const espn = require('./espn');
const { loadLogos } = require('./logos');
const ui = require('./ui');
const casino = require('./casino');
const { announce } = require('./social');

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);
const bot = new Client({ intents: [GatewayIntentBits.Guilds] });
const EPHEMERAL = MessageFlags.Ephemeral;
const HOUR = 3600e3, DAY = 24 * HOUR;
const BOOKS = ['winamax_fr', 'unibet_fr', 'betclic_fr', 'pinnacle', 'williamhill', 'onexbet']; // 10 max = même coût
const MARKETS = { B: 'player_goal_scorer_anytime', P: 'player_assists' };
const slips = new Map(); // coupons en cours
const pending = new Map(); // évite de payer deux fois si deux clics en même temps
let creditsLeft = null;

// CHANNEL_ID : un ou plusieurs salons, séparés par des virgules
const CHANNEL_IDS = (process.env.CHANNEL_ID ?? '').split(',').map(id => id.trim()).filter(Boolean);
async function getChannels() {
  const found = await Promise.all(CHANNEL_IDS.map(id => bot.channels.fetch(id)
    .catch(e => { console.error('Salon inaccessible', id, e.message); return null; })));
  return found.filter(Boolean);
}
const send = (channel, msg) => channel.send(msg).catch(e => console.error('Envoi impossible', channel.id, e.message));

// Un seul post par salon et par jour, même après un redémarrage
async function postOnce(channel, day, message) {
  const key = { channel_id: channel.id, day };
  const { error } = await db.from('daily_posts').insert(key);
  if (error) {
    if (error.code !== '23505') console.error('daily_posts', error.message); // 23505 = déjà posté
    return;
  }
  if (!await send(channel, message)) await db.from('daily_posts').delete().match(key); // échec : on réessaiera
}

const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const iso = t => new Date(t).toISOString();

// ---------- Odds API ----------
async function oddsApi(path, params = {}) {
  const q = new URLSearchParams({ apiKey: process.env.ODDS_API_KEY, ...params });
  const res = await fetch(`https://api.the-odds-api.com/v4/sports/${path}?${q}`);
  if (!res.ok) throw new Error(`Odds API ${res.status}: ${await res.text()}`);
  const left = res.headers.get('x-requests-remaining');
  if (left !== null) creditsLeft = Number(left);
  console.log(path, '| crédits restants :', left);
  return res.json();
}

function extractOdds(ev) {
  const odds = {};
  const books = BOOKS.map(k => ev.bookmakers.find(b => b.key === k)).filter(Boolean);
  const markets = key => books.flatMap(b => b.markets.filter(m => m.key === key));
  for (const o of markets('h2h')[0]?.outcomes ?? []) {
    odds[o.name === ev.home_team ? '1' : o.name === ev.away_team ? '2' : 'N'] = o.price;
  }
  const totals = markets('totals').find(m => m.outcomes.some(o => o.point === 2.5));
  for (const o of totals?.outcomes ?? []) if (o.point === 2.5) odds[o.name === 'Over' ? 'O' : 'U'] = o.price;
  return odds;
}

// Ne paie que si c'est utile : la liste des matchs (/events) est gratuite
async function refreshOdds() {
  const refreshed = [];
  for (const league of Object.keys(ui.LEAGUES)) {
    const now = Date.now();
    const events = (await oddsApi(`${league}/events`))
      .filter(e => new Date(e.commence_time) > now && new Date(e.commence_time) < now + 30 * DAY);
    if (!events.length) continue;
    const known = check(await db.from('matches').select('id, updated_at').eq('league', league));
    const age = now - Math.max(0, ...known.map(m => new Date(m.updated_at).getTime()));
    const soon = events.some(e => new Date(e.commence_time) < now + 3 * DAY);
    const missing = events.some(e => !known.some(m => m.id === e.id));
    if (!(soon && age > 20 * HOUR) && !(missing && age > 3 * DAY)) continue;

    const data = await oddsApi(`${league}/odds`, {
      bookmakers: BOOKS.join(','), markets: 'h2h,totals',
      commenceTimeTo: iso(now + 30 * DAY).replace(/\.\d+Z$/, 'Z'),
    });
    const rows = data.filter(ev => new Date(ev.commence_time) > now)
      .map(ev => ({
        id: ev.id, league, home: ev.home_team, away: ev.away_team,
        commence_at: ev.commence_time, odds: extractOdds(ev), updated_at: iso(now),
      }))
      .filter(r => Object.keys(r.odds).length);
    if (rows.length) { check(await db.from('matches').upsert(rows)); refreshed.push(league); }
  }
  return refreshed;
}

// Un seul marché à la fois (1 crédit), gardé 48h pour tout le serveur
async function playerOdds(m, type) {
  const has = Object.keys(m.player_odds).some(p => p.startsWith(`${type}:`));
  const age = Date.now() - new Date(m.player_fetch[type] ?? 0);
  if (age < (has ? 48 : 6) * HOUR) return m;

  const now = new Date();
  const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
  if (creditsLeft !== null && creditsLeft - 1 < daysLeft * 7) throw new Error('Quota du mois presque atteint : plus de nouvelles cotes joueurs.');
  const data = await oddsApi(`${m.league}/events/${m.id}/odds`, { regions: 'us', markets: MARKETS[type] });
  // Le bookmaker le plus complet seulement, pour éviter les joueurs en double
  const best = data.bookmakers.flatMap(b => b.markets).filter(x => x.key === MARKETS[type])
    .sort((x, y) => y.outcomes.length - x.outcomes.length)[0];
  const odds = { ...m.player_odds };
  for (const o of best?.outcomes ?? []) {
    if (type === 'P' ? o.name !== 'Over' || o.point !== 0.5 : o.name !== 'Yes') continue;
    if (o.description && !/no (goal)?scorer/i.test(o.description)) odds[`${type}:${o.description}`] = o.price;
  }
  const update = { player_odds: odds, player_fetch: { ...m.player_fetch, [type]: iso(now) } };
  check(await db.from('matches').update(update).eq('id', m.id));
  return { ...m, ...update };
}

// "Décisif" (but ou passe) n'existe pas dans l'API : cote estimée à partir des deux autres
function decisive(odds) {
  const names = type => Object.keys(odds).filter(p => p.startsWith(`${type}:`)).map(p => p.slice(2));
  const out = {};
  for (const name of names('B')) {
    const passer = espn.findPlayer(names('P'), name);
    if (!passer) continue;
    const none = (1 - 1 / odds[`B:${name}`]) * (1 - 1 / odds[`P:${passer}`]);
    out[`D:${name}`] = Math.max(1.01, Math.round(100 / (1 - none)) / 100);
  }
  return out;
}

// ---------- Résultats (ESPN, 0 crédit) ----------
async function updateResults() {
  const legs = check(await db.from('legs')
    .select('pick, matches!inner(*), bets!inner(status)')
    .eq('bets.status', 'pending')
    .lt('matches.commence_at', iso(Date.now() - 2 * HOUR)));
  const byMatch = new Map();
  for (const l of legs) {
    const entry = byMatch.get(l.matches.id) ?? { match: l.matches, picks: new Set() };
    if (/^[BPD]:/.test(l.pick)) entry.picks.add(l.pick);
    byMatch.set(l.matches.id, entry);
  }
  for (const { match, picks } of byMatch.values()) {
    if (match.home_score !== null && [...picks].every(p => p in match.results)) continue;
    try {
      const slug = espn.SLUGS[match.league];
      const day = iso(match.commence_at).slice(0, 10).replaceAll('-', '');
      const board = await espn.get(`${slug}/scoreboard?dates=${day}`);
      const found = espn.findEvent(board.events ?? [], match);
      if (!found) { console.log('Match introuvable chez ESPN :', match.home, '-', match.away); continue; }
      if (!found.e.status.type.completed) continue;
      const update = { home_score: Number(found.home.score), away_score: Number(found.away.score) };
      if (picks.size) {
        const ev = espn.matchEvents(await espn.get(`${slug}/summary?event=${found.e.id}`));
        if (ev.played.length) {
          update.results = { ...match.results };
          for (const pick of picks) update.results[pick] = espn.playerResult(ev, pick);
        }
      }
      check(await db.from('matches').update(update).eq('id', match.id));
    } catch (e) {
      console.error(match.home, '-', match.away, e.message);
    }
  }
  const done = check(await db.rpc('settle_bets'));
  const channels = done.length ? await getChannels() : [];
  for (const channel of channels) {
    for (const b of done.filter(b => b.guild_id === channel.guildId)) await send(channel, ui.result(b));
  }
}

// ---------- Données des écrans ----------
const getMatch = async id => check(await db.from('matches').select('*').eq('id', id).single());
const parisDay = d => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
const nextMatches = async league => {
  let q = db.from('matches').select('*').gt('commence_at', iso(Date.now())).order('commence_at').limit(100);
  if (league) q = q.eq('league', league);
  return check(await q);
};
// Les matchs d'un championnat pour sa prochaine journée
const upcoming = async league => {
  const all = await nextMatches(league);
  return all.filter(m => parisDay(m.commence_at) === parisDay(all[0].commence_at));
};
const menuView = async count => ui.menu(await nextMatches(), count);

// Fortune = argent disponible + mises en jeu : parier ne fait pas reculer au classement
async function fortunes(guildId) {
  const players = check(await db.from('players').select('user_id, balance').eq('guild_id', guildId));
  const open = check(await db.from('bets').select('user_id, stake').match({ guild_id: guildId, status: 'pending' }));
  const engaged = new Map();
  for (const b of open) engaged.set(b.user_id, (engaged.get(b.user_id) ?? 0) + Number(b.stake));
  return players.map(p => ({
    user_id: p.user_id, cash: Number(p.balance), engaged: engaged.get(p.user_id) ?? 0,
    total: Number(p.balance) + (engaged.get(p.user_id) ?? 0),
  })).sort((a, b) => b.total - a.total);
}

// Crée le joueur s'il n'existe pas encore
async function walletOf(i, userId = i.user.id) {
  check(await db.from('players').upsert({ guild_id: i.guildId, user_id: userId }, { ignoreDuplicates: true }));
  const all = await fortunes(i.guildId);
  const mine = all.find(p => p.user_id === userId);
  return { ...mine, rank: all.filter(p => p.total > mine.total).length + 1 };
}

async function profileView(i, user = i.user) {
  const wallet = await walletOf(i, user.id);
  const bets = check(await db.from('bets').select('*, legs(match_id)')
    .match({ guild_id: i.guildId, user_id: user.id }).order('id', { ascending: false }));
  const stats = check(await db.rpc('player_stats', { p_guild: i.guildId, p_user: user.id }));
  return ui.profile(user, wallet, bets, stats);
}
async function betsView(i) {
  const query = () => db.from('bets').select('*, legs(pick, odds, matches(home, away))')
    .match({ guild_id: i.guildId, user_id: i.user.id }).order('id', { ascending: false });
  const open = check(await query().eq('status', 'pending'));
  const done = check(await query().neq('status', 'pending').limit(5));
  return ui.myBets(open, done, slips.get(`${i.guildId}:${i.user.id}`)?.length ?? 0);
}
const slipView = async i => {
  const legs = slips.get(`${i.guildId}:${i.user.id}`) ?? [];
  return ui.slip(legs, legs.length ? (await walletOf(i)).cash : undefined);
};
const hubView = async i => ui.hub(await walletOf(i));
const topView = async i => ui.ranking((await fortunes(i.guildId)).slice(0, 10));

// ---------- Virements ----------
async function send_money(i) {
  const user = i.options.getUser('joueur');
  const amount = Math.round(i.options.getNumber('montant') * 100) / 100;
  if (user.bot) return text('⚠️ Les bots n\'ont pas de portefeuille.');
  const { data, error } = await db.rpc('transfer', { p_guild: i.guildId, p_from: i.user.id, p_to: user.id, p_amount: amount });
  if (error) return text(`⚠️ ${error.message}`);
  await announce(i, `💸 <@${i.user.id}> envoie **${ui.money(amount)}** à <@${user.id}>`, [user.id]);
  return text(`✅ Envoyé. Il te reste **${ui.money(data)}**.`);
}

// ---------- Admin (tests) ----------
const isAdmin = i => i.memberPermissions?.has(PermissionFlagsBits.Administrator);
const text = content => ({ content, embeds: [], components: [], files: [], attachments: [] });

async function give(i) {
  if (!isAdmin(i)) return text('⛔ Réservé aux admins.');
  const user = i.options.getUser('joueur') ?? i.user;
  const amount = i.options.getNumber('montant');
  await walletOf(i, user.id); // crée le joueur au besoin
  const balance = check(await db.rpc('casino_move', { p_guild: i.guildId, p_user: user.id, p_stake: 0, p_payout: amount }));
  return text(`✅ +${ui.money(amount)} pour <@${user.id}>. Solde : **${ui.money(balance)}**`);
}

function askReset(i) {
  if (!isAdmin(i)) return text('⛔ Réservé aux admins.');
  const user = i.options.getUser('joueur') ?? i.user;
  const confirm = new ButtonBuilder().setCustomId(`reset:${user.id}`).setLabel('Confirmer le reset').setStyle(ButtonStyle.Danger);
  return { ...text(`⚠️ Effacer **tous les tickets et stats** de <@${user.id}> et le remettre à 100 € ?`),
    components: [new ActionRowBuilder().addComponents(confirm)] };
}

async function resetPlayer(i, userId) {
  if (!isAdmin(i)) return text('⛔ Réservé aux admins.');
  check(await db.rpc('reset_player', { p_guild: i.guildId, p_user: userId }));
  slips.delete(`${i.guildId}:${userId}`);
  casino.reset(`${i.guildId}:${userId}`);
  return text(`✅ <@${userId}> repart de zéro avec 100 €.`);
}

// ---------- Interactions ----------
async function addPick(i, key, matchId, pick) {
  const m = await getMatch(matchId);
  const odds = m.odds[pick] ?? m.player_odds[pick];
  const current = slips.get(key) ?? [];
  const same = l => l.match_id === matchId && l.pick === pick;
  // Recliquer retire ; un choix incompatible remplace l'ancien
  const clash = l => l.match_id === matchId && (
    [['1', 'N', '2'], ['O', 'U']].some(g => g.includes(l.pick) && g.includes(pick))
    || (/^[BPD]:/.test(l.pick) && l.pick.slice(2) === pick.slice(2) && (l.pick[0] === 'D' || pick[0] === 'D')));
  const removing = current.some(same);
  const legs = current.filter(l => !same(l) && (removing || !clash(l)));
  if (removing) { slips.set(key, legs); return i.editReply(ui.matchCard(m, legs)); }
  if (!odds || new Date(m.commence_at) <= new Date()) return i.followUp({ content: 'Cote indisponible.', flags: EPHEMERAL });
  if (legs.length >= 10) return i.followUp({ content: '10 sélections maximum.', flags: EPHEMERAL });
  legs.push({ match_id: matchId, pick, odds, match: ui.title(m), label: ui.pickLabel(m, pick) });
  slips.set(key, legs);
  // Depuis la fiche on y reste pour enchaîner ; depuis une liste de joueurs on revient à la fiche
  return i.editReply(ui.matchCard(m, legs));
}

async function bet(i, key, stake) {
  const legs = slips.get(key) ?? [];
  if (!legs.length) return i.editReply(ui.slip([]));
  slips.delete(key); // évite le double pari sur double clic
  const { data, error } = await db.rpc('place_bet', {
    p_guild: i.guildId, p_user: i.user.id, p_stake: stake,
    p_legs: legs.map(({ match_id, pick }) => ({ match_id, pick })),
  });
  if (error) {
    slips.set(key, legs);
    return i.followUp({ content: `⚠️ ${error.message}`, flags: EPHEMERAL });
  }
  const saved = check(await db.from('bets').select('total_odds').eq('id', data).single());
  await i.editReply(ui.placed(data, stake, saved.total_odds, (await walletOf(i)).cash));
  const lines = legs.map(l => `-# ${l.match} : ${l.label}`).join('\n');
  await announce(i, `🎫 <@${i.user.id}> mise **${ui.money(stake)}** à la cote **${Number(saved.total_odds).toFixed(2)}**\n${lines}`.slice(0, 1900));
}

async function handle(i) {
  const key = `${i.guildId}:${i.user.id}`;
  const count = () => slips.get(key)?.length ?? 0;

  if (i.isChatInputCommand()) {
    await i.deferReply({ flags: ['classement', 'profil'].includes(i.commandName) ? undefined : EPHEMERAL });
    const screens = {
      menu: () => hubView(i),
      casino: () => ui.casino(),
      aide: () => ui.rules(),
      paris: () => menuView(count()),
      ticket: () => slipView(i),
      mestickets: () => betsView(i),
      profil: () => profileView(i, i.options.getUser('joueur') ?? i.user),
      classement: () => topView(i),
      envoyer: () => send_money(i),
      peche: async () => { await casino.play(i, db, walletOf, 'fish'); },
      give: () => give(i),
      reset: () => askReset(i),
      credits: () => ({ content: !i.memberPermissions?.has(PermissionFlagsBits.Administrator) ? '⛔ Réservé aux admins.'
        : creditsLeft === null ? 'Pas encore connu.' : `Crédits Odds API restants : **${creditsLeft}** / 500` }),
    };
    const screen = await screens[i.commandName]();
    return screen && i.editReply(screen);
  }

  if (i.isModalSubmit()) {
    await i.deferUpdate();
    const stake = Math.round(Number(i.fields.getTextInputValue('amount').replace(',', '.')) * 100) / 100;
    if (!(stake >= 1 && Number.isFinite(stake))) return i.followUp({ content: 'Mise invalide.', flags: EPHEMERAL });
    const [kind, game] = i.customId.split(':');
    if (kind === 'cmodal') {
      if (stake > (await walletOf(i)).cash) return i.followUp({ content: 'Solde insuffisant.', flags: EPHEMERAL });
      return casino.play(i, db, walletOf, game, game === 'slot' ? 'spin' : 'start', stake);
    }
    return bet(i, key, stake);
  }
  if (!i.isButton() && !i.isStringSelectMenu()) return;
  const [action, a, b] = i.customId.split(':');

  const casinoModal = ['bj', 'slot', 'heist'].includes(action) && a === 'other';
  if (action === 'custom' || casinoModal) {
    const input = new TextInputBuilder().setCustomId('amount').setLabel('Mise en €').setStyle(TextInputStyle.Short);
    return i.showModal(new ModalBuilder().setCustomId(casinoModal ? `cmodal:${action}` : 'modal').setTitle('Ta mise')
      .addComponents(new ActionRowBuilder().addComponents(input)));
  }

  // Dans sa fenêtre privée on remplace l'écran ; depuis le salon on en ouvre une
  if (i.message.flags.has(EPHEMERAL)) await i.deferUpdate();
  else await i.deferReply({ flags: EPHEMERAL });

  if (action === 'reset') return i.editReply(await resetPlayer(i, a));
  if (action === 'home') return i.editReply(await hubView(i));
  if (action === 'sport') return i.editReply(await menuView(count()));
  if (action === 'casino') return i.editReply(ui.casino());
  if (action === 'fish') return casino.play(i, db, walletOf, 'fish', a);
  if (['bj', 'slot', 'heist', 'asc'].includes(action)) return casino.play(i, db, walletOf, action, a, b);
  if (action === 'help') return i.editReply(ui.rules());
  if (action === 'league') return i.editReply(ui.matchList(a, await upcoming(a), count()));
  if (action === 'match') return i.editReply(ui.matchCard(await getMatch(i.values[0]), slips.get(key)));
  if (action === 'card') return i.editReply(ui.matchCard(await getMatch(a), slips.get(key)));
  if (action === 'coupon') return i.editReply(await slipView(i));
  if (action === 'bets') return i.editReply(await betsView(i));
  if (action === 'profile' || action === 'balance') return i.editReply(await profileView(i));
  if (action === 'top') return i.editReply(await topView(i));
  if (action === 'pick') return addPick(i, key, a, b);
  if (action === 'player') return addPick(i, key, a, i.values[0]);
  if (action === 'stake') return bet(i, key, Number(a));
  if (action === 'clear') { slips.delete(key); return i.editReply(ui.slip([])); }
  if (action === 'remove') {
    slips.set(key, (slips.get(key) ?? []).filter(l => `${l.match_id}|${l.pick}` !== i.values[0]));
    return i.editReply(await slipView(i));
  }
  if (action === 'players') {
    let m = await getMatch(a);
    if (new Date(m.commence_at) <= new Date()) return i.editReply({ content: 'Le match a déjà commencé.', embeds: [], components: [], attachments: [] });
    try {
      // "Décisif" a besoin des deux listes. Une seule demande à la fois par match.
      const load = async () => {
        let fresh = await getMatch(a);
        for (const type of b === 'D' ? ['B', 'P'] : [b]) fresh = await playerOdds(fresh, type);
        return fresh;
      };
      const next = (pending.get(a) ?? Promise.resolve()).catch(() => {}).then(load);
      pending.set(a, next);
      m = await next;
      m = { ...m, player_odds: { ...m.player_odds, ...decisive(m.player_odds) } };
      if (b === 'D') check(await db.from('matches').update({ player_odds: m.player_odds }).eq('id', a));
    } catch (e) {
      console.error(e);
      return i.followUp({ content: `⚠️ ${e.message.startsWith('Quota') ? e.message : 'Cotes joueurs indisponibles.'}`, flags: EPHEMERAL });
    }
    return i.editReply(ui.players(m, b, count()));
  }
}

bot.on(Events.InteractionCreate, i => handle(i).catch(e => console.error(e)));

// ---------- Tâches automatiques ----------
const refreshLogos = () => loadLogos(bot).catch(e => console.error('Logos', e.message));

let lastDay, running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const now = new Date();
    const day = now.toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' });
    const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }));
    if (hour >= 9 && lastDay !== day) {
      lastDay = day;
      await refreshOdds();
      await refreshLogos(); // ne télécharge que les logos manquants
      // Un message neuf par salon : discord.js modifie l'objet à l'envoi
      for (const channel of await getChannels()) await postOnce(channel, day, await menuView(0));
    }
    await updateResults(); // gratuit : vérifié toutes les 15 minutes
  } catch (e) {
    console.error(e);
  } finally {
    running = false;
  }
}

async function start() {
  const commands = [
    ['menu', 'Accueil Gamble Life'], ['paris', 'Les matchs et les cotes'], ['casino', 'Les jeux du casino'],
    ['ticket', 'Ton ticket à valider'], ['mestickets', 'Tes tickets joués'], ['aide', 'Tickets et combinés, comment ça marche'],
    ['profil', 'Ta fortune et tes statistiques'], ['classement', 'Les 10 plus grosses fortunes'], ['credits', 'Crédits API restants (admins)'],
    ['envoyer', 'Donner de l\'argent à un joueur'], ['peche', 'Ta pêche du jour (argent gratuit)'],
    ['give', 'Ajouter de l\'argent (admins)'], ['reset', 'Remettre un joueur à zéro (admins)'],
  ].map(([name, description]) => {
    const command = new SlashCommandBuilder().setName(name).setDescription(description);
    if (name === 'profil') command.addUserOption(o => o.setName('joueur').setDescription('Voir le profil d\'un autre joueur'));
    if (name === 'envoyer') {
      command.addUserOption(o => o.setName('joueur').setDescription('À qui ?').setRequired(true));
      command.addNumberOption(o => o.setName('montant').setDescription('Montant en €').setRequired(true).setMinValue(1));
    }
    if (name === 'give') command.addNumberOption(o => o.setName('montant').setDescription('Montant en €').setRequired(true).setMinValue(1));
    if (name === 'give' || name === 'reset') command.addUserOption(o => o.setName('joueur').setDescription('Toi par défaut'));
    if (['credits', 'give', 'reset'].includes(name)) command.setDefaultMemberPermissions(PermissionFlagsBits.Administrator);
    return command;
  });
  // Commandes installées sur tous les serveurs, y compris ceux rejoints plus tard
  const register = guild => guild.commands.set(commands).catch(e => console.error('Commandes', guild.name, e.message));
  bot.on(Events.GuildCreate, register);
  await Promise.all(bot.guilds.cache.map(register));
  await oddsApi('soccer_epl/events').catch(e => console.error(e.message)); // gratuit, donne le solde de crédits
  await refreshLogos();
  console.log(`Connecté : ${bot.user.tag}`);
  await tick();
  setInterval(tick, 15 * 60e3);
}

if (require.main === module) {
  bot.once(Events.ClientReady, () => start().catch(console.error));
  // Petit serveur web pour Render gratuit
  require('http').createServer((req, res) => res.end('ok')).listen(process.env.PORT || 3000);
  bot.login(process.env.DISCORD_TOKEN);
}
module.exports = { handle, updateResults, refreshOdds, bot };
