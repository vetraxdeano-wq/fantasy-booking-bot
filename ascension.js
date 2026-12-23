// L'Ascension : 10 étages, on encaisse ou on monte. Le sommet fait tomber le jackpot commun.
const { AttachmentBuilder, ButtonStyle } = require('discord.js');
const { money } = require('./ui');
const { tower } = require('./visuels');
const { record: log } = require('./social');

const TICKET = 10; // prix fixe : sinon on viserait le jackpot avec 1 €
// [portes, portes sûres, gain à la sortie] de chaque étage
const FLOORS = [
  [3, 2, 1.25], [3, 2, 1.8], [3, 2, 2.7],
  [2, 1, 5.2], [2, 1, 10.5], [2, 1, 20],
  [3, 1, 60], [3, 1, 180], [3, 1, 550],
  [4, 1, 1800],
];
const TOP = FLOORS.length;
const games = new Map(); // parties en cours (perdues si le bot redémarre)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const prize = n => TICKET * FLOORS[n - 1][2];
const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

// Les portes sûres sont tirées au hasard, sans tenir compte du choix du joueur
function safeDoors([doors, safe]) {
  const left = Array.from({ length: doors }, (_, n) => n), out = new Set();
  while (out.size < safe) out.add(left.splice(Math.floor(Math.random() * left.length), 1)[0]);
  return out;
}

const picture = (view, data) => {
  view.files = [new AttachmentBuilder(tower(FLOORS, data), { name: 'tour.png' })];
  view.embeds[0].setImage('attachment://tour.png');
  return view;
};

// Annonce publique : un échec d'envoi (permissions) ne bloque pas la partie
const shout = (i, content) => i.channel?.send({ content, allowedMentions: { parse: [] } }).catch(e => console.error('Annonce', e.message));

async function play({ i, db, key, cash, action, arg, btn, screen }) {
  const back = () => btn('casino', '↩️ Casino');
  const who = `<@${i.user.id}>`;

  const live = (g, note = '', reveal) => {
    const tag = `${g.id}-${g.n}`; // ignore les doubles clics
    const [doors, safe] = FLOORS[g.n];
    const view = screen(`🗼 Étage ${g.n + 1} sur ${TOP}`,
      `${note}${g.n ? `## En poche : ${money(prize(g.n))}\n` : ''}${safe} porte${safe > 1 ? 's' : ''} sûre${safe > 1 ? 's' : ''} sur ${doors}. `
      + `Réussi, tu passes à **${money(prize(g.n + 1))}**${g.n === TOP - 1 ? ` **+ le jackpot (${money(g.pot)})**` : ''}.`,
      [Array.from({ length: doors }, (_, k) => btn(`asc:door:${tag}-${k}`, `🚪 Porte ${k + 1}`, ButtonStyle.Primary)),
        g.n ? [btn(`asc:cash:${tag}`, `💰 Encaisser ${money(prize(g.n))}`, ButtonStyle.Success)] : []]);
    return picture(view, { done: g.n, pot: g.pot, reveal });
  };

  const over = async (title, text, color, data) => {
    games.delete(key);
    const view = screen(title, text, [[btn('asc:start', `🔁 Retenter (${money(TICKET)})`, ButtonStyle.Success), btn('asc', 'Panthéon'), back()]], color);
    return i.editReply(picture(view, data));
  };
  const record = g => db.rpc('ascension_record', { p_guild: i.guildId, p_user: i.user.id, p_floor: g.n }).then(check);

  const g = games.get(key);
  if (g) {
    if (g.busy) return;
    const [id, floor, door] = arg.split('-').map(Number);
    if (id !== g.id || floor !== g.n) return i.editReply(live(g));
    g.busy = true;
    try {
      if (action === 'cash' && g.n) {
        const balance = check(await db.rpc('casino_move', { p_guild: i.guildId, p_user: i.user.id, p_stake: 0, p_payout: prize(g.n) }));
        await log(db, i, 'asc', TICKET, prize(g.n));
        const next = g.n + 1;
        return await over('💰 Tu redescends les poches pleines', `## +${money(prize(g.n))}\nL'étage ${next} valait ${money(prize(next))}.\nSolde : **${money(balance)}**`,
          0x2bb673, { done: g.n, pot: g.pot });
      }
      if (action !== 'door' || !(door >= 0 && door < FLOORS[g.n][0])) return await i.editReply(live(g));
      await i.editReply(screen('🚪 La porte grince…', '# 🤫 . . .', []));
      await sleep(g.n >= 6 ? 2500 : 1000); // plus on monte, plus on fait durer
      const safe = safeDoors(FLOORS[g.n]);
      const reveal = { floor: g.n, door, safe };
      if (!safe.has(door)) {
        await record(g);
        await log(db, i, 'asc', TICKET, 0, g.n >= 6); // déjà annoncé à partir de l'étage 7
        if (g.n >= 6) await shout(i, `💀 ${who} chute à l'étage ${g.n + 1} de l'Ascension avec **${money(prize(g.n))}** en poche.`);
        return await over('💀 Piégé !', `La porte ${door + 1} cachait le vide. Tu perds tout${g.n ? `, dont les ${money(prize(g.n))} en poche` : ''}.`,
          0x8b2942, { done: g.n, pot: g.pot, reveal, lost: true });
      }
      g.n++;
      await record(g);
      if (g.n === TOP) {
        const jackpot = Number(check(await db.rpc('ascension_summit', { p_guild: i.guildId, p_user: i.user.id, p_gain: prize(TOP) })));
        await log(db, i, 'asc', TICKET, prize(TOP) + jackpot, true);
        await shout(i, `# 👑 SOMMET ATTEINT 👑\n${who} a vaincu l'Ascension et rafle **${money(prize(TOP) + jackpot)}** !`);
        return await over('👑 TU ES AU SOMMET', `## +${money(prize(TOP) + jackpot)}\ndont ${money(jackpot)} de jackpot. Ton nom entre au panthéon.`,
          0xf2c14e, { done: TOP, pot: 0, reveal });
      }
      if (g.n >= 6) await shout(i, `🗼 ${who} est à l'étage ${g.n} de l'Ascension avec **${money(prize(g.n))}** en poche… encaisser ou monter ?`);
      return await i.editReply(live(g, '✅ **Bonne porte !**\n', reveal));
    } finally {
      g.busy = false;
    }
  }

  if (action === 'start' && cash >= TICKET) {
    games.set(key, { busy: true }); // réserve la place avant le débit
    let pot;
    try {
      pot = Number(check(await db.rpc('ascension_start', { p_guild: i.guildId, p_user: i.user.id, p_ticket: TICKET })));
    } catch (e) {
      games.delete(key);
      throw e;
    }
    const game = { id: Date.now(), n: 0, pot, busy: false };
    games.set(key, game);
    return i.editReply(live(game));
  }

  const pot = check(await db.from('casino_jackpot').select('pot').eq('guild_id', i.guildId).maybeSingle())?.pot ?? 0;
  const all = check(await db.from('ascension_records').select('user_id, best, summits').eq('guild_id', i.guildId)
    .order('summits', { ascending: false }).order('best', { ascending: false }));
  const mine = all.find(r => r.user_id === i.user.id)?.best ?? 0;
  const board = all.slice(0, 5).map((r, n) => `\`${n + 1}\` <@${r.user_id}> · ${r.summits ? `👑 ×${r.summits}` : `étage ${r.best}`}`).join('\n');
  const view = screen('🗼 L\'Ascension', `## Jackpot : ${money(pot)}\nTicket ${money(TICKET)}. 10 étages, une mauvaise porte et tout s'envole.\n`
    + `Ton record : **${mine ? `étage ${mine}` : 'aucun'}**\n### Panthéon\n${board || 'Personne. La première place est à prendre.'}`,
  [[...(cash >= TICKET ? [btn('asc:start', `🎟️ Monter (${money(TICKET)})`, ButtonStyle.Success)] : []), back()]]);
  return i.editReply(picture(view, { done: 0, pot: Number(pot) }));
}

module.exports = { play, reset: key => games.delete(key), FLOORS, TICKET };
