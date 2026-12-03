/* DuayChai Station POS: drink artwork.
   Small flat illustrations in the app's own style (thin ink outline, warm flat colours), one per drink.
   drinkArt(item) returns an SVG string (4:3). Drinks without their own drawing get one from their category. */
(function () {
  'use strict';
  const INK = '#2b2b2b', PAPER = '#fbfaf7', GLASS = '#f4f1ea';
  const C = {
    espresso: '#4a2c1d', crema: '#c98b55', coffee: '#6b4129', milk: '#f3e8d6', foam: '#fbf6ec',
    milktea: '#e8894a', matcha: '#8fae5b', lemontea: '#c98a2e', lemon: '#f2cf4a', cocoa: '#7d4f3b',
    coconut: '#efe4d0', husk: '#8a5a3c', straw: '#c0392b', paper: '#e4cfae'
  };
  const BG = { espresso: '#efe4d6', slowbar: '#ebe2d3', tea: '#e5eadb', special: '#f1e3da', other: '#ece9e2' };
  let n = 0;

  const svg = (bg, body) =>
    `<svg class="art" viewBox="0 0 160 120" role="img" aria-hidden="true"><rect width="160" height="120" fill="${bg}"/>` +
    `<circle cx="80" cy="64" r="46" fill="#fff" opacity=".35"/>${body}</svg>`;
  const steam = (xs, y = 40) => xs.map(x =>
    `<path d="M${x} ${y} q-5 -6 0 -11 q5 -5 0 -11" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>`).join('');
  const ice = (pts) => pts.map(([x, y, r = 0]) =>
    `<rect x="${x}" y="${y}" width="13" height="13" rx="3" transform="rotate(${r} ${x + 6.5} ${y + 6.5})" fill="#fff" opacity=".55" stroke="${INK}" stroke-width="1" stroke-opacity=".35"/>`).join('');
  const saucer = (rx = 50) => `<ellipse cx="80" cy="101" rx="${rx}" ry="8" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>`;

  // a cup on a saucer; top = what is on the drink (latte art etc.)
  function cup(bg, liquid, top = '', hot = true, small = false) {
    const k = small ? 0.72 : 1, w = 36 * k, y = small ? 64 : 50, b = 96;
    const body = `M${80 - w} ${y} L${80 + w} ${y} Q${80 + w - 2} ${b - 4} ${80 + w * .35} ${b} L${80 - w * .35} ${b} Q${80 - w + 2} ${b - 4} ${80 - w} ${y} Z`;
    return svg(bg, (hot ? steam(small ? [72, 88] : [66, 80, 94], y - 10) : '') + saucer(small ? 36 : 50) +
      `<path d="M${80 + w - 3} ${y + 10} q${small ? 13 : 18} 0 ${small ? 12 : 16} ${small ? 10 : 14} q-2 ${small ? 9 : 12} -${small ? 14 : 18} ${small ? 8 : 10}" fill="none" stroke="${INK}" stroke-width="2.2"/>` +
      `<path d="${body}" fill="${PAPER}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>` +
      `<ellipse cx="80" cy="${y}" rx="${w - 3}" ry="${small ? 5 : 7.5}" fill="${liquid}" stroke="${INK}" stroke-width="1.6"/>` + top);
  }
  // a mug, straight sides
  function mug(bg, liquid, top = '', hot = true) {
    return svg(bg, (hot ? steam([68, 82, 96], 32) : '') +
      `<path d="M106 54 q20 0 18 18 q-2 16 -20 14" fill="none" stroke="${INK}" stroke-width="2.4"/>` +
      `<path d="M50 40 L110 40 L107 99 Q107 104 102 104 L58 104 Q53 104 53 99 Z" fill="${PAPER}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>` +
      `<ellipse cx="80" cy="40" rx="30" ry="6.5" fill="${liquid}" stroke="${INK}" stroke-width="1.6"/>` + top);
  }
  // a tall glass; layers = [[fromY, colour], ...] top to bottom, extra = ice / straw / garnish drawn on top
  function glass(bg, layers, extra = '', wave = '') {
    const id = 'g' + (++n), path = 'M54 26 L60 101 Q60 104 63 104 L97 104 Q100 104 100 101 L106 26 Z';
    return svg(bg, `<clipPath id="${id}"><path d="${path}"/></clipPath>` +
      `<path d="${path}" fill="${GLASS}"/>` +
      `<g clip-path="url(#${id})">${layers.map(([y, c]) => `<rect x="40" y="${y}" width="80" height="${110 - y}" fill="${c}"/>`).join('')}${wave}${extra}</g>` +
      `<path d="${path}" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>` +
      `<path d="M62 34 L66 94" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>`);
  }
  const straw = (c = C.straw) => `<path d="M95 6 L86 80" stroke="${INK}" stroke-width="6" stroke-linecap="round"/><path d="M95 6 L86 80" stroke="${c}" stroke-width="3.4" stroke-linecap="round"/>`;
  const heart = (y) => `<path d="M80 ${y + 4} c-7 -5 -8 -10 -4 -12 c2 -1 4 0 4 2 c0 -2 2 -3 4 -2 c4 2 3 7 -4 12z" fill="${C.foam}"/>`;
  const leaf = (y) => `<path d="M68 ${y} q12 -9 24 0 q-12 9 -24 0z" fill="${C.foam}"/><path d="M70 ${y} L92 ${y}" stroke="${C.crema}" stroke-width="1"/>`;

  const ART = {
    espresso: () => cup(BG.espresso, C.crema, `<ellipse cx="80" cy="64" rx="15" ry="2.8" fill="${C.espresso}" opacity=".45"/>`, true, true),
    americano: () => mug(BG.espresso, C.espresso),
    latte: () => cup(BG.espresso, C.crema, leaf(50) + `<path d="M74 47 q6 -4 12 0" stroke="${C.foam}" stroke-width="2" fill="none"/>`),
    cappuccino: () => cup(BG.espresso, C.foam, `<ellipse cx="80" cy="50" rx="24" ry="4.5" fill="${C.crema}" opacity=".55"/>` + heart(48) +
      [[66, 48], [92, 49], [74, 53], [88, 46]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".9" fill="${C.coffee}"/>`).join('')),
    flatwhite: () => cup(BG.espresso, C.crema, `<path d="M70 50 q10 -8 20 0 M72 52 q8 -5 16 0 M74 48 q6 -4 12 0" stroke="${C.foam}" stroke-width="1.8" fill="none" stroke-linecap="round"/>`),
    mocha: () => cup(BG.espresso, C.cocoa, `<path d="M58 50 l6 -3 l6 5 l6 -5 l6 5 l6 -5 l6 5 l6 -3" stroke="${C.foam}" stroke-width="1.6" fill="none" stroke-linejoin="round"/>`),
    drip: () => svg(BG.slowbar,
      `<path d="M60 70 Q50 100 66 104 L94 104 Q110 100 100 70 Z" fill="${GLASS}" stroke="${INK}" stroke-width="2.2"/>` +
      `<path d="M55 92 Q57 104 66 104 L94 104 Q103 104 105 92 Z" fill="${C.coffee}"/>` +
      `<path d="M60 70 Q50 100 66 104 L94 104 Q110 100 100 70 Z" fill="none" stroke="${INK}" stroke-width="2.2"/>` +
      `<path d="M48 34 L112 34 L97 64 L63 64 Z" fill="${C.paper}" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>` +
      `<path d="M56 64 L104 64 L101 70 L59 70 Z" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>` +
      `<path d="M80 74 q-2 4 0 6 q2 -2 0 -6z" fill="${C.coffee}"/><path d="M80 84 q-2 4 0 6 q2 -2 0 -6z" fill="${C.coffee}"/>` +
      `<path d="M58 40 L102 40" stroke="${INK}" stroke-width="1.2" opacity=".35"/>`),
    coldbrew: () => {
      const id = 'j' + (++n), body = 'M56 34 L104 34 L104 98 Q104 104 98 104 L62 104 Q56 104 56 98 Z';
      return svg(BG.slowbar, `<clipPath id="${id}"><path d="${body}"/></clipPath>` +
        `<path d="M104 46 h10 q6 0 6 6 v26 q0 6 -6 6 h-10" fill="none" stroke="${INK}" stroke-width="2.4"/>` +
        `<path d="${body}" fill="${GLASS}"/><g clip-path="url(#${id})"><rect x="50" y="44" width="60" height="70" fill="${C.espresso}"/>` +
        ice([[62, 44, -10], [80, 48, 12], [68, 60, 6]]) + `</g>` +
        `<path d="${body}" fill="none" stroke="${INK}" stroke-width="2.2"/>` +
        `<rect x="54" y="26" width="52" height="9" rx="2" fill="${PAPER}" stroke="${INK}" stroke-width="2"/>` +
        `<path d="M62 42 L62 96" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".45"/>`);
    },
    dirty: () => {
      const id = 'd' + (++n), body = 'M54 46 L106 46 L101 102 Q101 104 98 104 L62 104 Q59 104 59 102 Z';
      return svg(BG.slowbar, `<clipPath id="${id}"><path d="${body}"/></clipPath><path d="${body}" fill="${GLASS}"/>` +
        `<g clip-path="url(#${id})"><rect x="50" y="56" width="60" height="50" fill="${C.milk}"/>` +
        `<path d="M50 56 L110 56 L110 70 Q98 64 90 74 Q80 86 70 72 Q62 62 50 76 Z" fill="${C.espresso}"/>` +
        `<path d="M64 80 q6 6 12 -2 M84 84 q5 4 10 -3" stroke="${C.coffee}" stroke-width="2" fill="none" opacity=".6"/></g>` +
        `<path d="${body}" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>` +
        `<path d="M62 52 L65 98" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>`);
    },
    milktea: () => glass(BG.tea, [[36, C.milktea]], ice([[62, 40, -8], [80, 46, 10], [66, 58, 4]]) + straw(),
      `<path d="M40 36 L120 36 L120 31 L40 31 Z" fill="${C.foam}"/>`),
    matcha: () => glass(BG.tea, [[36, C.matcha], [66, C.milk]], ice([[62, 40, -8], [82, 44, 10]]) + straw('#4e7d3a'),
      `<path d="M40 66 Q60 58 80 66 T120 66 L120 70 Q100 76 80 68 T40 70 Z" fill="${C.matcha}" opacity=".7"/>`),
    lemontea: () => glass(BG.tea, [[34, C.lemontea]], ice([[60, 38, -8], [80, 44, 10], [68, 58, 4]]) + straw('#e0a72e')) +
      '',
    coconut: () => glass(BG.special, [[36, C.coffee], [36, C.coffee]], ice([[62, 50, -8], [82, 56, 10]]) + straw('#8a5a3c'),
      `<path d="M40 30 L120 30 L120 46 Q110 42 100 47 Q90 52 80 46 Q70 41 60 47 Q50 52 40 46 Z" fill="${C.coconut}"/>` +
      [[64, 38], [76, 35], [90, 39], [98, 34]].map(([x, y]) => `<rect x="${x}" y="${y}" width="4" height="2" rx="1" fill="#fff"/>`).join('')),
    cocoa: () => mug(BG.special, C.cocoa, [[66, 36, -12], [78, 34, 8], [90, 37, -4]].map(([x, y, r]) =>
      `<rect x="${x}" y="${y}" width="10" height="8" rx="2.5" transform="rotate(${r} ${x + 5} ${y + 4})" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`).join(''))
  };
  // coconut coffee: add a half coconut beside the glass
  const baseCoconut = ART.coconut;
  ART.coconut = () => baseCoconut().replace('</svg>',
    `<path d="M22 104 a18 18 0 0 1 36 0 Z" fill="${C.husk}" stroke="${INK}" stroke-width="2"/><path d="M27 104 a13 13 0 0 1 26 0 Z" fill="#fff"/></svg>`);
  // lemon tea: a lemon slice on the rim
  const baseLemon = ART.lemontea;
  ART.lemontea = () => baseLemon().replace('</svg>',
    `<circle cx="106" cy="30" r="13" fill="${C.lemon}" stroke="${INK}" stroke-width="2"/><circle cx="106" cy="30" r="9" fill="#fbe9a0"/>` +
    [0, 60, 120].map(a => `<path d="M106 30 l${(9 * Math.cos(a * Math.PI / 180)).toFixed(1)} ${(9 * Math.sin(a * Math.PI / 180)).toFixed(1)} M106 30 l${(-9 * Math.cos(a * Math.PI / 180)).toFixed(1)} ${(-9 * Math.sin(a * Math.PI / 180)).toFixed(1)}" stroke="${C.lemon}" stroke-width="1.4"/>`).join('') + '</svg>');

  // drinks the owner adds later: a drawing from the category and options
  function fallback(item) {
    const iced = item.opts && item.opts.includes('temp') ? false : true;
    if (item.cat === 'tea') return ART.milktea();
    if (item.cat === 'special') return ART.cocoa();
    if (item.cat === 'slowbar') return iced ? ART.coldbrew() : ART.drip();
    return ART.latte();
  }
  window.drinkArt = (item) => (ART[item.id] || (() => fallback(item)))();
})();
