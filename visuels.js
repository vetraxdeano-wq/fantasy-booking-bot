// Images de la machine à sous et du blackjack
const path = require('path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');
GlobalFonts.registerFromPath(path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf', 'DejaVuSans-Bold.ttf'), 'GL');

function pen(w, h, bg) {
  const c = createCanvas(w, h), x = c.getContext('2d');
  const box = (px, py, bw, bh, color, r = 14) => { x.fillStyle = color; x.beginPath(); x.roundRect(px, py, bw, bh, r); x.fill(); };
  const frame = (px, py, bw, bh, color, lw = 5, r = 14) => { x.strokeStyle = color; x.lineWidth = lw; x.beginPath(); x.roundRect(px, py, bw, bh, r); x.stroke(); };
  const text = (t, px, py, size, color = '#fff') => { x.fillStyle = color; x.font = `${size}px GL`; x.textAlign = 'center'; x.fillText(t, px, py); };
  const disc = (px, py, r, color) => { x.fillStyle = color; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill(); };
  const shape = (points, color) => { x.fillStyle = color; x.beginPath(); points.forEach(([a, b], n) => x[n ? 'lineTo' : 'moveTo'](a, b)); x.closePath(); x.fill(); };
  box(0, 0, w, h, bg, 0);
  return { c, x, box, frame, text, disc, shape };
}

// Symboles dessinés à la main : le serveur n'a pas de police d'emojis
const SYMBOLS = {
  '🍒': (p, a, b) => {
    p.x.strokeStyle = '#2f8f4e'; p.x.lineWidth = 6; p.x.beginPath();
    p.x.moveTo(a - 25, b + 20); p.x.quadraticCurveTo(a - 10, b - 30, a + 22, b - 48); p.x.quadraticCurveTo(a + 15, b - 10, a + 27, b + 18); p.x.stroke();
    for (const [dx, dy] of [[-27, 27], [29, 25]]) { p.disc(a + dx, b + dy, 24, '#d7263d'); p.disc(a + dx - 7, b + dy - 8, 6, '#ff8a9a'); }
  },
  '🍋': (p, a, b) => {
    p.x.fillStyle = '#f4d03f'; p.x.beginPath(); p.x.ellipse(a, b, 55, 39, -0.5, 0, 7); p.x.fill();
    p.disc(a + 49, b - 26, 8, '#f4d03f'); p.disc(a - 49, b + 26, 8, '#f4d03f'); p.disc(a - 14, b - 12, 9, '#fbe98a');
  },
  '🔔': (p, a, b) => {
    p.x.fillStyle = '#e9a820'; p.x.beginPath(); p.x.arc(a, b - 8, 34, Math.PI, 0); p.x.lineTo(a + 50, b + 32); p.x.lineTo(a - 50, b + 32); p.x.fill();
    p.box(a - 55, b + 28, 110, 13, '#c98a0c', 6); p.disc(a, b + 50, 11, '#c98a0c'); p.disc(a, b - 45, 8, '#c98a0c');
  },
  '⭐': (p, a, b) => p.shape(Array.from({ length: 10 }, (_, n) => {
    const r = n % 2 ? 25 : 58, t = -Math.PI / 2 + n * Math.PI / 5;
    return [a + r * Math.cos(t), b + 4 + r * Math.sin(t)];
  }), '#ff9f1c'),
  '💎': (p, a, b) => {
    p.shape([[a - 32, b - 40], [a + 32, b - 40], [a + 58, b - 10], [a, b + 52], [a - 58, b - 10]], '#35b9e9');
    p.shape([[a - 32, b - 40], [a + 32, b - 40], [a + 20, b - 10], [a - 20, b - 10]], '#a8e6ff');
    p.shape([[a - 20, b - 10], [a + 20, b - 10], [a, b + 52]], '#1d8fc4');
  },
};

// reels : 3 symboles, null = rouleau qui tourne
function slots(reels, { gauge = 0, banner = 'TENTE TA CHANCE', win = false, lost = false } = {}) {
  const p = pen(600, 340, lost ? '#2a0c13' : '#15121f');
  p.box(20, 15, 560, 52, win ? '#f2c14e' : '#343044');
  p.text(banner, 300, 51, 28, win ? '#15121f' : '#f2c14e');
  reels.forEach((s, n) => {
    const px = 20 + n * 190;
    p.box(px, 82, 180, 190, s ? '#f6f1e7' : '#cfc8ba');
    if (s) SYMBOLS[s](p, px + 90, 177);
    else for (let k = 0; k < 7; k++) p.box(px + 35, 100 + k * 24, 110, 10, '#9c95a8', 5);
    p.frame(px, 82, 180, 190, win ? '#f2c14e' : '#6b6482');
  });
  for (let n = 0; n < 9; n++) p.box(20 + n * 63, 292, 55, 26, n < gauge ? '#f2c14e' : '#343044', 7);
  return p.c.toBuffer('image/png');
}

const SUITS = { '♠️': ['♠', '#171321'], '♥️': ['♥', '#d7263d'], '♦️': ['♦', '#d7263d'], '♣️': ['♣', '#171321'] };
function hand(p, cards, y, hide) {
  const step = Math.min(108, 440 / Math.max(cards.length - 1, 1));
  const start = 300 - (step * (cards.length - 1) + 100) / 2;
  cards.forEach((card, n) => {
    const px = start + n * step;
    if (hide && n) {
      p.box(px, y, 100, 140, '#8b2942', 10); p.frame(px + 7, y + 7, 86, 126, '#f2c14e', 3, 7);
      return p.text('GL', px + 50, y + 81, 30, '#f2c14e');
    }
    const [suit, color] = SUITS[card.s];
    p.box(px, y, 100, 140, '#fdfaf2', 10); p.frame(px, y, 100, 140, '#0004', 2, 10);
    p.text(card.r, px + 28, y + 35, 28, color); p.text(suit, px + 58, y + 110, 70, color);
  });
}

function table(player, dealer, { done, me, them, banner, win, lost }) {
  const p = pen(600, 440, lost ? '#3b0d14' : '#0f5132');
  p.frame(8, 8, 584, 424, '#f2c14e', 4, 24);
  p.text(`CROUPIER · ${done ? them : '?'}`, 300, 40, 20, '#d9eadf'); hand(p, dealer, 54, !done);
  p.text(`TOI · ${me}`, 300, 240, 20, '#d9eadf'); hand(p, player, 254);
  if (banner) { p.box(90, 402, 420, 34, win ? '#f2c14e' : '#15121f', 10); p.text(banner, 300, 427, 21, win ? '#15121f' : '#fff'); }
  return p.c.toBuffer('image/png');
}

module.exports = { slots, table };

// La tour : étage 1 en bas. reveal = { floor, door, safe } après le choix d'une porte
function tower(floors, { done = 0, pot = 0, reveal, lost }) {
  const p = pen(600, 620, lost ? '#2a0c13' : '#15121f');
  p.text(`JACKPOT ${Number(pot).toLocaleString('fr-FR')} €`, 300, 36, 26, '#f2c14e');
  floors.forEach(([doors, safe, mult], n) => {
    const y = 560 - n * 56;
    const passed = n < done, current = n === done && !lost;
    p.box(20, y, 560, 50, lost && reveal?.floor === n ? '#da373c' : passed ? '#1f8a4c' : '#343044', 9);
    if (current) p.frame(20, y, 560, 50, '#f2c14e', 4, 9);
    p.text(`${n + 1}`, 48, y + 33, 22);
    p.text(`×${mult.toLocaleString('fr-FR')}`, 130, y + 33, 24, passed ? '#fff' : '#f2c14e');
    // Portes : révélées sur l'étage joué, cachées ailleurs
    for (let k = 0; k < doors; k++) {
      const px = 250 + k * 62, shown = reveal?.floor === n;
      p.box(px, y + 7, 44, 36, shown ? (reveal.safe.has(k) ? '#3ddc84' : '#7a1f26') : '#1d1a29', 6);
      if (shown && reveal.door === k) p.frame(px - 3, y + 4, 50, 42, '#fff', 4, 8);
      p.text(shown ? (reveal.safe.has(k) ? '✓' : '✗') : '?', px + 22, y + 33, 22, shown ? '#15121f' : '#8d86a6');
    }
    p.text(`${safe}/${doors}`, 540, y + 32, 17, '#d5d2e0');
  });
  return p.c.toBuffer('image/png');
}
module.exports.tower = tower;
