/* Dark Horse: the racecourse behind the game.
   The whole page is a side-on racecourse: sky, the Washington skyline in the haze, hills, a tree line with a grandstand, then the
   infield, the rail and the dirt track along the bottom of the screen. The horse stays put on screen and the world scrolls past
   (parallax) as the score grows. Distance IS score: every point is K units of track, a distance pole stands at every 100 points,
   the finish post at a perfect day (7 x 100), and the horse's NOSE is always exactly on its score. A distance meter along the
   bottom of the track fills with the same number, and trivia.js can follow it (onPts) so the header total counts with the horse.
   The gallop is a four-beat rotary gallop (hind, hind, fore, fore, then a moment of suspension). Each leg is a three-part chain
   (upper leg, cannon, pastern and hoof) placed by inverse kinematics: a hoof on the ground stays planted on the track while the
   body passes over it (its speed is the track's speed), then folds and swings forward. The body bounces and pitches once per
   stride, the head and neck counter the pitch, and the mane and tail follow through a moment later.
   API for trivia.js:  DHScene.set(points, lap)   DHScene.run(from, to, {lap, label, big, delay, onPts}) -> true if it animates   DHScene.balk()
   Performance: scrolling layers are wide strips moved with translate3d (no per-frame SVG repaints), no filters or blur, one
   requestAnimationFrame loop that only runs while the horse moves.
   Decorative only (aria-hidden). No style attributes in markup (the site's CSP): positions are set through element.style. */
(function () {
  'use strict';
  if (!document.body || document.body.getAttribute('data-game') !== 'trivia') return;
  var MOTION = !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  var K = 6;                    // track units per point
  var STRIP = 190, GROUND = 146; // the front strip's height and the hoof line inside it (units)
  var HS = 1.65;                // horse scale (horse units -> track units)
  var NOSE = 46;                // the horse's nose, in horse units ahead of its origin: the nose is what stands on the score
  var lap = 700, pts = 0, s = 1, vw = 0, horseX = 0, originX = 0;
  var NS = 'http://www.w3.org/2000/svg';
  var D2R = Math.PI / 180;
  function mk(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function px(v) { return r2(v) + 'px'; }

  /* ---------------------------------------------------------------- scenery tiles
     Each layer is one SVG a tile wider than the screen, filled with a repeating pattern. Scrolling moves the whole SVG with a
     transform (the compositor does it; nothing repaints) and wraps every tile width. */
  var uid = 0, LAYERS = [];
  function layer(parent, cls, H, w, factor, inner) {
    var id = 'dhs' + (++uid);
    var box = mk('div', 'dhs-layer ' + cls, parent);
    box.innerHTML = '<svg xmlns="' + NS + '" preserveAspectRatio="none" focusable="false"><defs>' +
      '<pattern id="' + id + '" width="' + w + '" height="' + H + '" patternUnits="userSpaceOnUse">' + inner + '</pattern></defs>' +
      '<rect x="0" y="0" width="100%" height="' + H + '" fill="url(#' + id + ')"/></svg>';
    var L = { box: box, svg: box.firstChild, H: H, w: w, f: factor };
    LAYERS.push(L);
    return L;
  }

  // the Mall in the haze: Washington Monument, the Capitol, the Lincoln Memorial and low city blocks
  var SKY_W = 1500;
  function skyline() {
    var b = '', x;
    var blocks = [[20, 128, 60], [86, 136, 40], [130, 124, 46], [420, 132, 70], [500, 126, 38], [548, 134, 54], [612, 128, 40], [980, 130, 56], [1046, 136, 44], [1240, 126, 60], [1310, 134, 50], [1372, 130, 70], [1450, 136, 40]];
    blocks.forEach(function (k) { b += '<rect x="' + k[0] + '" y="' + k[1] + '" width="' + k[2] + '" height="' + (150 - k[1]) + '"/>'; });
    for (x = 0; x < SKY_W; x += 34) b += '<ellipse cx="' + (x + 17) + '" cy="' + (146 - (x * 7 % 9)) + '" rx="22" ry="' + (9 + (x * 13 % 6)) + '"/>';
    return '<g class="far">' + b +
      '<path d="M282 150L298 150L295.4 30L290 21L284.6 30Z"/>' +                                                   // Washington Monument
      '<path d="M730 150V124H770V116H800V104H806V96H854V104H860V116H890V124H930V150Z"/>' +                       // Capitol wings and base
      '<path d="M808 97C808 70 852 70 852 97Z"/><rect x="826" y="64" width="8" height="10"/><path d="M828 64h4l-1-9h-2z"/>' +  // dome, lantern, statue
      '<path d="M1108 150V124H1112V121H1198V124H1202V150Z"/>' +                                                   // Lincoln Memorial
      '</g>';
  }
  var HILL_W = 1300;
  function hills() { return '<path class="hill1" d="M0 120V70C140 46 290 52 430 68C580 86 720 40 880 44C1030 48 1160 74 1300 70V120Z"/>'; }
  var HILL2_W = 1100;
  function hills2() { return '<path class="hill2" d="M0 90V58C120 40 260 46 380 56C520 68 640 34 790 38C930 42 1020 60 1100 58V90Z"/>'; }
  var TREE_W = 1000;
  function trees() {
    var t = '', i, xs = [30, 70, 112, 150, 196, 236, 274, 640, 682, 722, 766, 806, 850, 892, 936, 972];
    xs.forEach(function (x, i) { var r = 20 + (i * 7 % 9), y = 92 - (i * 5 % 12); t += '<circle cx="' + x + '" cy="' + y + '" r="' + r + '"/><circle cx="' + (x + 12) + '" cy="' + (y + 8) + '" r="' + (r - 5) + '"/>'; });
    var stand = '<g class="stand"><rect class="st-base" x="320" y="62" width="280" height="58"/><rect class="st-seat" x="328" y="70" width="264" height="30"/>' +
      '<path class="st-roof" d="M306 64H614L598 48H322Z"/><rect class="st-base" x="320" y="100" width="280" height="4"/>';
    for (i = 0; i < 9; i++) stand += '<rect class="st-col" x="' + (330 + i * 32) + '" y="64" width="3" height="40"/>';
    [360, 460, 560].forEach(function (x, k) { stand += '<rect class="st-pole" x="' + x + '" y="24" width="2" height="26"/><path class="' + (k === 1 ? 'st-flag2' : 'st-flag') + '" d="M' + (x + 2) + ' 25h16l-3 5 3 5h-16z"/>'; });
    return '<g class="tree">' + t + '</g>' + stand + '</g>';
  }
  // the front strip: infield turf with mowing stripes, the far rail, the dirt track with hoof-scuffed marks
  var STRIPE_W = 180, RAIL_W = 60, MARK_W = 260;
  function marks() {
    var m = '', i;
    for (i = 0; i < 14; i++) m += '<ellipse cx="' + ((i * 97) % MARK_W) + '" cy="' + (78 + (i * 37) % 104) + '" rx="' + (6 + i % 5 * 3) + '" ry="1.2"/>';
    return '<g class="mk">' + m + '</g>';
  }

  /* ---------------------------------------------------------------- the horse and jockey (side on, facing right, hooves on y = 0)
     Legs: pivot inside the body (hidden behind it, so the pivot may slide a little like a shoulder or hip), then the upper leg (u),
     the cannon (c) and the pastern with the hoof (p). xc: where the hoof sits under the pivot at rest. o: the leg's footfall in the
     stride (far hind, near hind, far fore, near fore: a rotary gallop on the near lead). */
  var LEGS = [
    { x: -23, y: -45.5, u: 28, c: 13, p: 7, xc: 0, o: 0.10, f: 0, far: 0 },
    { x: -20, y: -45.5, u: 28, c: 13, p: 7, xc: 0, o: 0.00, f: 0, far: 1 },
    { x: 17, y: -42.5, u: 24, c: 13, p: 7, xc: 4, o: 0.42, f: 1, far: 0 },
    { x: 20, y: -42.5, u: 24, c: 13, p: 7, xc: 4, o: 0.32, f: 1, far: 1 }];
  var SHAPE = {
    fu: '<path class="coat" d="M-4.8 -3C-5.4 8 -3.4 18 -2.5 24L2.5 24C3.3 17 5 7 4.4 -3Z"/>',
    hu: '<path class="coat" d="M-9 -4C-10.5 7 -7.5 18 -3.2 28L2.4 28C4.8 18 8.4 6 8 -4Z"/>',
    fc: '<path class="coat" d="M-2.4 -1L2.4 -1L2.1 13L-2.1 13Z"/><circle class="coat" cx=".3" cy="13" r="2.6"/>',
    hc: '<path class="coat" d="M-3.4 -2C-3.6 1 -2.6 3 -2.2 5L-2.1 13L2.2 13L2.7 -1Z"/><circle class="coat" cx=".2" cy="13" r="2.6"/>',
    pa: '<path class="pt" d="M-2 -.5L2 -.5L2.4 3.2L4.6 7L-1.6 7L-2.1 3.2Z"/>'
  };
  function legSvg(L) {
    return '<g class="leg' + (L.far ? ' far' : '') + '"><g>' + (L.f ? SHAPE.fu : SHAPE.hu) +
      '<g>' + (L.f ? SHAPE.fc : SHAPE.hc) + '<g>' + SHAPE.pa + '</g></g></g></g>';
  }
  var VB = { x: -84, y: -108, w: 146, h: 116 };
  var HORSE_SVG = '<svg xmlns="' + NS + '" viewBox="' + VB.x + ' ' + VB.y + ' ' + VB.w + ' ' + VB.h + '" focusable="false"><defs>' +
    '<linearGradient id="dhsCoat" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a4b2c"/><stop offset=".55" stop-color="#4a2c1b"/><stop offset="1" stop-color="#2a1810"/></linearGradient>' +
    '<radialGradient id="dhsShade" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#000" stop-opacity=".32"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient></defs>' +
    '<ellipse class="shade" cx="0" cy="0" rx="38" ry="4" fill="url(#dhsShade)" transform="translate(-2 1)"/>' +
    '<g class="hb">' +
      legSvg(LEGS[1]) + legSvg(LEGS[3]) + legSvg(LEGS[0]) + legSvg(LEGS[2]) +
      '<g class="tail" transform="translate(-31.5 -57)">' +
        '<path class="hair tail-idle" d="M0 -2C-5 -1 -8 4 -9 12C-10 20 -8 28 -7 34C-5 30 -4 22 -3.5 15C-3 8 -1 4 1 3Z"/>' +
        '<g class="tail-run"><path class="hair" d="M0 -2.5C-10 -4 -20 -3 -29 4C-24 3 -17 4 -11 7C-17 9 -22 12 -27 17C-17 14 -8 10 1 3Z"/>' +
        '<path class="hair tip" d="M-24 4C-29 5 -33 8 -36 12C-31 10 -27 10 -23 11Z"/></g></g>' +
      '<path class="coat" d="M-24 -61C-30 -60 -34 -55 -33.5 -49C-33 -44 -31 -40 -27 -37C-22 -33.5 -16 -33 -10 -33.5C0 -32.5 10 -32.5 16 -34C22 -35.5 28 -40 30 -46C31.5 -51 29 -56 26 -58C22 -61 17 -62.5 13 -61.5C6 -58 -2 -57 -8 -58C-14 -59.5 -19 -61.5 -24 -61Z"/>' +
      '<g class="neck"><g transform="rotate(22 14 -58)">' +
        '<path class="coat" d="M12 -61.5C15 -69 20 -77 26 -82.5C28 -84 30.5 -84.5 32.5 -83.5C36 -80 40.5 -73 44 -67.5C45 -65.5 44 -63.3 41.5 -63.6C39.5 -63.8 37 -65.5 35 -67.5C33 -69.5 31.5 -70.5 30 -69.5C29 -64 29.5 -57 29.5 -50Z"/>' +
        '<path class="blaze" d="M33.6 -82C36.6 -78 39.6 -73 42.6 -68.6L41.6 -67.7C38.6 -72 35.6 -77 32.7 -81.2Z"/>' +
        '<path class="coat" d="M29 -83L29.6 -89L32 -84Z"/>' +
        '<circle class="eye" cx="31.2" cy="-79.6" r=".9"/>' +
        '<g class="mane"><path class="hair" d="M27.5 -82.5C24 -80 21 -74 18 -70C16 -67 14 -64 12 -61.5L9.6 -62.4C11 -64 11.6 -66.6 12.6 -68.4C11.2 -68.6 10.6 -69.2 11 -70C13 -71 14.6 -72.4 15.6 -73.4C14.8 -74.4 15 -75.2 16 -75.6C17.6 -76.4 19.4 -78.4 20.6 -79.6C20.4 -80.6 21 -81.2 23.6 -82.2Z"/></g>' +
        '</g></g>' +
      '<path class="rein" d="M25.6 -66.6L44 -60.4"/>' +
      '<path class="cloth" d="M-9 -60.5H8.5L7.5 -49.5H-8Z"/><text class="cloth-n" x="-.2" y="-52">7</text>' +
      '<g class="jk">' +
        '<path class="breech" d="M-4 -66L9 -67L10.5 -64L6.5 -56.5L3.5 -57L6 -63.5L-3 -62Z"/>' +
        '<path class="boot" d="M6.6 -58.6L3.4 -57L3.8 -55.4L8.4 -55.8L8.8 -57.4Z"/>' +
        '<path class="silk" d="M-6 -66.5C-4 -72 6 -76.5 15 -76C17.6 -75.7 18.4 -73.2 16.6 -71.6C9 -70 1 -66 -3.5 -62.8Z"/>' +
        '<path class="silk-w" d="M2.5 -72.6L8.5 -74.6L10.5 -72L4.4 -69.8Z"/>' +
        '<path class="sleeve" d="M13 -74.5L22.5 -68.8L25.5 -67.2L24.5 -65.8L21 -67.5L11.5 -71.4Z"/>' +
        '<circle class="face" cx="23.4" cy="-77.4" r="1.7"/>' +
        '<circle class="helmet" cx="20.6" cy="-79.2" r="3.9"/><path class="helmet" d="M22.8 -80.6L27.2 -79.6L24 -78.2Z"/><path class="helmet-s" d="M17.4 -81.6Q20.6 -84.4 23.8 -81.6"/>' +
      '</g>' +
    '</g></svg>';

  /* ---------------------------------------------------------------- build */
  var root = mk('div', 'dhs'); root.setAttribute('aria-hidden', 'true');
  var back = mk('div', 'dhs-back', root);
  mk('div', 'dhs-sun', back);
  var stars = mk('div', 'dhs-stars', back);
  (function () {
    var d = '', i, x, y;
    for (i = 0; i < 70; i++) { x = (i * 137.5) % 1000; y = (i * 61.7) % 420; d += '<circle cx="' + r1(x) + '" cy="' + r1(y) + '" r="' + (i % 7 ? .9 : 1.6) + '"/>'; }
    stars.innerHTML = '<svg xmlns="' + NS + '" viewBox="0 0 1000 420" preserveAspectRatio="xMidYMin slice">' + d + '</svg>';
  })();
  var cloudBox = mk('div', 'dhs-clouds', back);
  [[6, 12, 1], [34, 6, .8], [58, 18, 1.2], [80, 9, .9], [102, 15, 1]].forEach(function (c, i) {
    var e = mk('div', 'dhs-cloud c' + i, cloudBox);
    e.innerHTML = '<svg xmlns="' + NS + '" viewBox="0 0 200 70"><path d="M18 60C4 60 2 44 16 41C14 26 34 20 44 30C50 12 82 8 92 28C102 16 128 18 130 36C146 30 164 40 158 52C176 52 180 60 170 62Z"/></svg>';
    e.style.left = c[0] + '%'; e.style.top = c[1] + '%'; e.style.setProperty('--cs', c[2]);
  });
  var L_SKY = layer(back, 'l-sky', 150, SKY_W, 0.06, skyline());
  var L_HILL = layer(back, 'l-hill', 120, HILL_W, 0.12, hills());
  var L_HILL2 = layer(back, 'l-hill2', 90, HILL2_W, 0.2, hills2());
  var L_TREE = layer(back, 'l-tree', 120, TREE_W, 0.36, trees());
  var strip = mk('div', 'dhs-strip', root);
  var gnd = mk('div', 'dhs-gnd', strip);
  // static: the turf and the dirt (gradient)
  gnd.innerHTML = '<svg xmlns="' + NS + '" class="dhs-ground" preserveAspectRatio="none" focusable="false"><defs>' +
    '<linearGradient id="dhsDirt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="d1"/><stop offset="1" class="d2"/></linearGradient></defs>' +
    '<rect class="turf" x="0" y="0" width="100%" height="64"/>' +
    '<rect class="dirt" x="0" y="62" width="100%" height="' + (STRIP - 62) + '" fill="url(#dhsDirt)"/></svg>';
  var ground = gnd.firstChild;
  // moving: mowing stripes, hoof marks (each a wide strip translated by the camera, factor 1)
  var L_STRIPE = layer(gnd, 'l-gnd', 62, STRIPE_W, 1, '<rect class="turf2" width="' + (STRIPE_W / 2) + '" height="62"/>');
  var L_MARK = layer(gnd, 'l-gnd', STRIP, MARK_W, 1, marks());
  // static again: the rail's shadow and its two bars, the inside edge of the track
  var rails = mk('div', 'dhs-rails', gnd);
  rails.innerHTML = '<svg xmlns="' + NS + '" class="dhs-ground" preserveAspectRatio="none" focusable="false">' +
    '<rect class="railshade" x="0" y="62" width="100%" height="5"/>' +
    '<rect class="post" x="0" y="34" width="100%" height="3.4"/><rect class="post" x="0" y="45" width="100%" height="2.4"/>' +
    '<rect class="edge" x="0" y="' + (STRIP - 6) + '" width="100%" height="6"/></svg>';
  var railSvg = rails.firstChild;
  var L_POST = layer(gnd, 'l-gnd', 64, RAIL_W, 1, '<rect class="post" x="0" y="34" width="3.2" height="28"/>');
  var world = mk('div', 'dhs-world', strip);
  var trail = mk('div', 'dhs-trail', strip);
  var horseBox = mk('div', 'dhs-horse', strip);
  horseBox.innerHTML = HORSE_SVG;
  var hsvg = horseBox.firstChild, hb = hsvg.querySelector('.hb'), neck = hsvg.querySelector('.neck'), mane = hsvg.querySelector('.mane'),
    tail = hsvg.querySelector('.tail'), tailRun = hsvg.querySelector('.tail-run'), jk = hsvg.querySelector('.jk'), rein = hsvg.querySelector('.rein'),
    shade = hsvg.querySelector('.shade');
  var legNodes = hsvg.querySelectorAll('.leg');   // drawn in the order LEGS[1], [3], [0], [2]
  var LEG_EL = [legNodes[2], legNodes[0], legNodes[3], legNodes[1]].map(function (g) {
    var a = g.firstChild, b = a.lastChild, c = b.lastChild;
    return { g: g, a: a, b: b, c: c };
  });
  // the distance meter: a bar along the bottom of the track that fills with the score, a mark at every 100 points
  var meter = mk('div', 'dhs-meter', strip);
  var mbar = mk('div', 'dhs-mbar', meter);
  var mfill = mk('i', 'dhs-mfill', mbar);
  var mticks = mk('div', 'dhs-mticks', mbar);
  var mval = mk('b', 'dhs-mval', meter);
  var meterMax = 700, meterW = 0, meterShown = -1;
  document.body.insertBefore(root, document.body.firstChild);
  document.body.classList.add('dhs-on');

  /* distance poles: one every 100 points (lap / 7) up to three laps; the finish post at one lap */
  function buildPoles() {
    world.innerHTML = '';
    var step = lap / 7, k, x, e, v;
    for (k = 1; k <= 21; k++) {
      v = Math.round(step * k); x = horseX / s + v * K;
      if (k === 7) {
        e = mk('div', 'dhs-finish', world);
        e.innerHTML = '<svg xmlns="' + NS + '" viewBox="0 0 70 62"><rect class="fp" x="8" y="16" width="4" height="46"/><rect class="fp" x="58" y="16" width="4" height="46"/>' +
          '<rect class="fb" x="4" y="6" width="62" height="20" rx="2"/><text class="ft" x="35" y="20.5">FINISH</text>' +
          '<g class="chk">' + [0, 1, 2, 3, 4, 5, 6, 7].map(function (i) { return '<rect x="' + (12 + (i % 4) * 4) + '" y="' + (30 + Math.floor(i / 4) * 4) + '" width="4" height="4"' + ((i + Math.floor(i / 4)) % 2 ? ' class="b"' : '') + '/>'; }).join('') + '</g></svg>';
        e.style.left = px((x - 35) * s); e.style.width = px(70 * s); e.style.top = '0px';
        var line = mk('div', 'dhs-line', world);
        line.style.left = px((x - 2.5) * s); line.style.top = px(64 * s); line.style.width = px(5 * s); line.style.height = px((STRIP - 70) * s);
      } else {
        e = mk('div', 'dhs-pole' + (k > 7 ? ' gold' : ''), world);
        e.innerHTML = '<svg xmlns="' + NS + '" viewBox="0 0 40 60"><rect class="pp" x="18" y="22" width="4" height="38"/><circle class="pd" cx="20" cy="15" r="13"/><text class="pt" x="20" y="19">' + v + '</text></svg>';
        e.style.left = px((x - 20) * s); e.style.width = px(40 * s); e.style.top = px(2 * s);
        var tick = mk('div', 'dhs-tick' + (k > 7 ? ' gold' : ''), world);   // the pole's line across the track: the horse's nose meets it
        tick.style.left = px((x - 1) * s); tick.style.top = px(66 * s); tick.style.width = px(2 * s); tick.style.height = px((STRIP - 74) * s);
      }
    }
  }
  /* the meter's scale: 0 to one lap, or further when a Dark Horse bonus carries the score past it */
  function buildMeter(max) {
    meterMax = max; meterShown = -1;
    mticks.innerHTML = '';
    var step = 100, n = Math.round(max / step), room = meterW / n, i, t;
    for (i = 1; i <= n; i++) {
      t = mk('span', 'dhs-mt' + (i * step === lap ? ' fin' : i * step > lap ? ' gold' : ''), mticks);
      t.style.left = r2(100 * i / n) + '%';
      if (room >= 34 || i * step === lap || i === n) t.setAttribute('data-l', i * step === lap ? 'Finish' : String(i * step));
    }
  }
  function meterTo(p) {
    var q = clamp(p / meterMax, 0, 1);
    mfill.style.transform = 'scaleX(' + r2(q * 1000) / 1000 + ')';
    mval.style.transform = 'translate3d(' + px(q * meterW) + ',0,0)';
    var v = Math.round(p);
    if (v !== meterShown) { meterShown = v; mval.textContent = v; }
  }

  /* ---------------------------------------------------------------- layout */
  function layout() {
    vw = document.documentElement.clientWidth || window.innerWidth;
    var vh = window.innerHeight;
    s = Math.max(0.5, Math.min(1.12, vh / 900, vw / 640));
    horseX = Math.max(196 * s, Math.min(vw * 0.36, 440));   // where the score is: the horse's nose, the meter's needle on the course
    originX = horseX - NOSE * HS * s;
    var stripPx = STRIP * s;
    document.documentElement.style.setProperty('--dhs-strip', r1(stripPx) + 'px');
    strip.style.height = px(stripPx);
    ground.setAttribute('viewBox', '0 0 ' + r1(vw / s) + ' ' + STRIP);
    railSvg.setAttribute('viewBox', '0 0 ' + r1(vw / s) + ' ' + STRIP);
    LAYERS.forEach(function (L) {
      var wu = Math.ceil(vw / s) + L.w;
      L.svg.setAttribute('viewBox', '0 0 ' + wu + ' ' + L.H);
      L.svg.style.width = px(wu * s); L.svg.style.height = px(L.H * s);
      L.box.style.height = px(L.H * s);
    });
    L_SKY.box.style.bottom = px(stripPx + 34 * s);
    L_HILL.box.style.bottom = px(stripPx + 12 * s);
    L_HILL2.box.style.bottom = px(stripPx - 4 * s);
    L_TREE.box.style.bottom = px(stripPx - 6 * s);
    L_STRIPE.box.style.top = '0px'; L_MARK.box.style.top = '0px'; L_POST.box.style.top = '0px';
    var u = HS * s;
    horseBox.style.width = px(VB.w * u); horseBox.style.height = px(VB.h * u);
    horseBox.style.left = px(originX + VB.x * u);
    horseBox.style.top = px(GROUND * s + VB.y * u);
    trail.style.left = px(originX - 150 * s); trail.style.width = px(130 * s);
    trail.style.top = px((GROUND - 58 * HS) * s); trail.style.height = px(28 * HS * s);
    speedFront.style.height = px(stripPx);
    SPEED.forEach(function (svg) { svg.style.width = px(vw + 900); });
    meter.style.bottom = px(2 * s);
    meterW = Math.max(40, meter.clientWidth || (vw - 32));
    buildPoles();
    buildMeter(meterMax);
    paint(pts);
  }
  /* move the world to a score: the horse's nose is at horseX, and the pole for score v is at horseX when the camera is at v */
  function paint(p) {
    var cam = p * K;
    for (var i = 0; i < LAYERS.length; i++) { var L = LAYERS[i]; L.svg.style.transform = 'translate3d(' + px(-((cam * L.f) % L.w) * s) + ',0,0)'; }
    world.style.transform = 'translate3d(' + px(-cam * s) + ',0,0)';
    cloudBox.style.transform = 'translate3d(' + px(-cam * 0.03 * s) + ',0,0)';
    meterTo(p);
  }

  /* ---------------------------------------------------------------- the gait
     pose = { by: body lift (down +), pr: body pitch (nose down +, degrees), legs: [{px, py, a, b, c}] (pivot slide, three joint angles),
              nk: neck, mn: mane, tl: tail, jy/jr: the jockey's counter-motion }
     Angles use SVG rotate(): 0 is straight down, positive swings the lower end backward. */
  function smooth(q) { return q * q * (3 - 2 * q); }
  function hermite(q, x0, x1, m0, m1) { var q2 = q * q, q3 = q2 * q; return (2 * q3 - 3 * q2 + 1) * x0 + (q3 - 2 * q2 + q) * m0 + (-2 * q3 + 3 * q2) * x1 + (q3 - q2) * m1; }
  var PC = { x: 0, y: -44 };   // the body pitches about its middle
  /* world (horse) coordinates -> the body group's own coordinates (undo translate(0, by) then rotate(pr) about PC) */
  function toBody(x, y, by, pr) {
    y -= by;
    var c = Math.cos(-pr * D2R), sn = Math.sin(-pr * D2R), dx = x - PC.x, dy = y - PC.y;
    return [PC.x + dx * c - dy * sn, PC.y + dx * sn + dy * c];
  }
  /* place one leg: hoof contact point (hx, hy) and the pastern's angle pa, all in body coordinates */
  function solve(L, hx, hy, pa, out) {
    var fx = hx + Math.sin(pa * D2R) * L.p, fy = hy - Math.cos(pa * D2R) * L.p;   // the fetlock, one pastern up from the hoof
    var tx = fx - L.x, ty = fy - L.y, d = Math.sqrt(tx * tx + ty * ty), reach = L.u + L.c - 0.15, slide = 0;
    if (d > reach) { slide = Math.min(6, d - reach); var k = slide / d; tx -= tx * k; ty -= ty * k; d -= slide; }   // the shoulder or hip gives a little
    var sx = (fx - L.x) - tx, sy = (fy - L.y) - ty;
    d = clamp(d, Math.abs(L.u - L.c) + 0.5, reach);
    var phi = Math.atan2(-tx, ty) / D2R;
    var al = Math.acos(clamp((L.u * L.u + d * d - L.c * L.c) / (2 * L.u * d), -1, 1)) / D2R;
    var A1 = L.f ? phi - al : phi + al;   // a foreleg's knee points forward, a hind leg's hock points back
    var kx = -Math.sin(A1 * D2R) * L.u, ky = Math.cos(A1 * D2R) * L.u;
    var A2 = Math.atan2(-(tx - kx), ty - ky) / D2R;
    out.px = L.x + sx; out.py = L.y + sy; out.a = A1; out.b = A2 - A1; out.c = pa - A2;
    return out;
  }
  function newPose() { return { by: 0, pr: 0, nk: 0, mn: 0, tl: 0, jy: 0, jr: 0, sh: 1, legs: [{}, {}, {}, {}] }; }
  var P_GAIT = newPose(), P_STAND = newPose(), P_FROM = newPose(), P_MIX = newPose(), P_BALK = newPose();
  /* the gallop at stride phase t (0..1) and speed vel (0..1) */
  function gaitPose(t, vel, P) {
    var w = 2 * Math.PI * t, i;
    P.by = (0.8 + 2.6 * vel) * Math.cos(w - 2 * Math.PI * 0.42);      // lowest while the forelegs take the weight, highest in the suspension
    P.pr = 1.6 * vel + (0.8 + 2.6 * vel) * Math.sin(w - 2 * Math.PI * 0.3);   // nose up off the hind legs, nose down onto the forelegs; a forward lean at speed
    P.nk = -1.5 + 7 * vel - P.pr * 0.85 + 4.5 * vel * Math.sin(w - 2 * Math.PI * 0.5);   // the head counters the pitch and reaches as the forelegs land
    P.mn = -5 * vel * Math.sin(w - 2 * Math.PI * 0.66) - 2 * vel;                        // the mane follows a beat later
    P.tl = (1 - vel) * 14 - 7 * vel * Math.sin(w - 2 * Math.PI * 0.74);                  // the tail streams out at speed, swinging behind the body's motion
    P.jy = -0.65 * P.by; P.jr = -0.75 * P.pr;                                             // the jockey stays level and quiet over the bounce
    P.sh = 1 + P.by * 0.035;
    var D = 0.44 - 0.1 * vel, Ls = 18 + 22 * vel;
    for (i = 0; i < 4; i++) {
      var L = LEGS[i], p = ((t - L.o) % 1 + 1) % 1, hx, hy, pa;
      if (p < D) {   // stance: the hoof is planted and the body passes over it
        var sp = p / D;
        hx = L.xc + Ls * (0.5 - sp); hy = 0;
        pa = -28 - 18 * vel * Math.sin(Math.PI * sp);   // the fetlock sinks under the load
      } else {       // swing: lift, fold, reach forward, and pull back to meet the ground at its speed
        var q = (p - D) / (1 - D), m = -Ls * (1 - D) / D * (L.f ? 0.45 : 0.75);
        hx = L.xc + hermite(q, -Ls / 2, Ls / 2, m, m);
        if (L.f) {
          hy = -(3 + 13 * vel) * Math.pow(Math.sin(Math.PI * q), 0.8);
          pa = -28 + (40 + 95 * vel) * (q < 0.82 ? Math.pow(Math.sin(Math.PI * q / 0.82), 1.2) : 0);
        } else {
          hy = -(2.5 + 9 * vel) * Math.sin(Math.PI * q);
          pa = -28 + (30 + 50 * vel) * (q < 0.88 ? Math.sin(Math.PI * q / 0.88) : 0);
        }
      }
      var b = toBody(L.x + hx, hy, P.by, P.pr);
      solve(L, b[0], b[1], pa, P.legs[i]);
    }
    return P;
  }
  function standPose(P) {
    P.by = 0; P.pr = 0; P.nk = 0; P.mn = 0; P.tl = 0; P.jy = 0; P.jr = 0; P.sh = 1;
    for (var i = 0; i < 4; i++) { var L = LEGS[i]; solve(L, L.x + L.xc + (L.f ? 0 : 2), 0, -28, P.legs[i]); }
    return P;
  }
  standPose(P_STAND);
  function copyPose(A, B) {
    B.by = A.by; B.pr = A.pr; B.nk = A.nk; B.mn = A.mn; B.tl = A.tl; B.jy = A.jy; B.jr = A.jr; B.sh = A.sh;
    for (var i = 0; i < 4; i++) { var a = A.legs[i], b = B.legs[i]; b.px = a.px; b.py = a.py; b.a = a.a; b.b = a.b; b.c = a.c; }
    return B;
  }
  function mixPose(A, B, w, out) {
    var v = 1 - w, i, k = ['by', 'pr', 'nk', 'mn', 'tl', 'jy', 'jr', 'sh'], j;
    for (j = 0; j < k.length; j++) out[k[j]] = A[k[j]] * v + B[k[j]] * w;
    for (i = 0; i < 4; i++) { var a = A.legs[i], b = B.legs[i], o = out.legs[i]; o.px = a.px * v + b.px * w; o.py = a.py * v + b.py * w; o.a = a.a * v + b.a * w; o.b = a.b * v + b.b * w; o.c = a.c * v + b.c * w; }
    return out;
  }
  var NECK_PIVOT = { x: 14, y: -58 }, BIT = { x: 44, y: -60.4 }, HAND = { x: 25.6, y: -66.6 }, JK_PIVOT = { x: 4, y: -62 };
  function rot(pt, deg, c) { var a = deg * D2R, cs = Math.cos(a), sn = Math.sin(a), dx = pt.x - c.x, dy = pt.y - c.y; return [c.x + dx * cs - dy * sn, c.y + dx * sn + dy * cs]; }
  var current = newPose();
  function apply(P) {
    copyPose(P, current);
    for (var i = 0; i < 4; i++) {
      var e = LEG_EL[i], l = P.legs[i], L = LEGS[i];
      e.g.setAttribute('transform', 'translate(' + r2(l.px) + ' ' + r2(l.py) + ')');
      e.a.setAttribute('transform', 'rotate(' + r1(l.a) + ')');
      e.b.setAttribute('transform', 'translate(0 ' + L.u + ') rotate(' + r1(l.b) + ')');
      e.c.setAttribute('transform', 'translate(0 ' + L.c + ') rotate(' + r1(l.c) + ')');
    }
    hb.setAttribute('transform', 'translate(0 ' + r2(P.by) + ') rotate(' + r2(P.pr) + ' ' + PC.x + ' ' + PC.y + ')');
    neck.setAttribute('transform', 'rotate(' + r2(P.nk) + ' ' + NECK_PIVOT.x + ' ' + NECK_PIVOT.y + ')');
    mane.setAttribute('transform', 'rotate(' + r2(P.mn) + ' 27.5 -82.5)');
    tail.setAttribute('transform', 'translate(-31.5 -57) rotate(' + r2(P.tl) + ')');
    jk.setAttribute('transform', 'translate(0 ' + r2(P.jy) + ') rotate(' + r2(P.jr) + ' ' + JK_PIVOT.x + ' ' + JK_PIVOT.y + ')');
    var bit = rot(BIT, P.nk, NECK_PIVOT), hand = rot(HAND, P.jr, JK_PIVOT);
    rein.setAttribute('d', 'M' + r1(hand[0]) + ' ' + r1(hand[1] + P.jy) + 'Q' + r1((hand[0] + bit[0]) / 2) + ' ' + r1((hand[1] + P.jy + bit[1]) / 2 + 1.2) + ' ' + r1(bit[0]) + ' ' + r1(bit[1]));
    shade.setAttribute('transform', 'translate(-2 1) scale(' + r2(P.sh) + ' 1)');
  }
  function stand() { apply(P_STAND); }

  /* hoof dust and the points pop-up */
  var dustN = 0;
  function dust(hx, vel) {
    if (dustN > 22) return;
    var d = mk('div', 'dhs-dust', strip); dustN++;
    d.style.left = px(originX + hx * HS * s); d.style.top = px((GROUND - 3) * s);
    d.style.setProperty('--ds', r2(s * (0.5 + vel * 0.9 + Math.random() * 0.4)));
    d.addEventListener('animationend', function () { d.remove(); dustN--; });
  }
  function pop(text, big) {
    if (!text) return;
    var e = mk('div', 'dhs-pop' + (big ? ' big' : ''), strip);
    e.textContent = text;
    e.style.left = px(horseX + 6 * s); e.style.top = px((GROUND - 100 * HS) * s);
    e.addEventListener('animationend', function () { e.remove(); });
  }

  /* ---------------------------------------------------------------- motion effects while galloping: speed lines and a soft streak (no filters) */
  function speedSvg(id) {
    var l = '', i;
    for (i = 0; i < 16; i++) {
      var y = (i * 53 + 17) % 300, len = 70 + (i * 97) % 190, x = (i * 211) % 900, h = 1.4 + (i % 3) * .7;
      l += '<rect x="' + x + '" y="' + y + '" width="' + len + '" height="' + h + '" rx="' + (h / 2) + '" opacity="' + (.45 + (i % 4) * .15) + '"/>';
    }
    return '<svg xmlns="' + NS + '" focusable="false"><defs><pattern id="' + id + '" width="900" height="300" patternUnits="userSpaceOnUse">' + l + '</pattern></defs>' +
      '<rect width="100%" height="100%" fill="url(#' + id + ')"/></svg>';
  }
  var speedBack = mk('div', 'dhs-speed dhs-speed-back', back), speedFront = mk('div', 'dhs-speed dhs-speed-front', strip);
  speedBack.innerHTML = speedSvg('dhsSpB'); speedFront.innerHTML = speedSvg('dhsSpF');
  var SPEED = [speedBack.firstChild, speedFront.firstChild];
  strip.insertBefore(trail, horseBox);
  function effects(vel, cam, big) {
    var a = clamp((vel - .35) / .65, 0, 1);
    speedBack.style.opacity = r2(a * .45); speedFront.style.opacity = r2(a * .6);
    SPEED[0].style.transform = 'translate3d(' + px(-((cam * s * 1.3) % 900)) + ',0,0)';
    SPEED[1].style.transform = 'translate3d(' + px(-((cam * s * 2.0) % 900)) + ',0,0)';
    trail.style.opacity = r2(a * (big ? .95 : .6));
    trail.style.transform = 'scaleX(' + r2(.5 + a * .7) + ')';
    trail.classList.toggle('gold', !!big);
  }
  function effectsOff() { speedBack.style.opacity = 0; speedFront.style.opacity = 0; trail.style.opacity = 0; }

  /* ---------------------------------------------------------------- public */
  var token = 0, raf = 0;
  function stop() { token++; if (raf) cancelAnimationFrame(raf); raf = 0; horseBox.classList.remove('run'); effectsOff(); }
  function set(p, lp) {
    stop();
    if (lp && lp !== lap) { lap = lp; buildPoles(); }
    pts = Math.max(0, p || 0);
    var mx = Math.max(lap, Math.ceil(pts / 100) * 100);
    if (mx !== meterMax) buildMeter(mx);
    stand(); paint(pts);
  }
  /* the run's speed profile: a smooth start (sine-squared), a flat-out middle and a smooth pull-up, normalised so it covers exactly 1 */
  var RA = .3, RB = .34, RAREA = 1 - RA / 2 - RB / 2;
  function runPos(k) {
    var x;
    if (k < RA) x = k / 2 - RA / (2 * Math.PI) * Math.sin(Math.PI * k / RA);
    else if (k <= 1 - RB) x = RA / 2 + (k - RA);
    else { var r = 1 - k; x = RAREA - (r / 2 - RB / (2 * Math.PI) * Math.sin(Math.PI * r / RB)); }
    return clamp(x / RAREA, 0, 1);
  }
  var VMAX = 0.34;   // flat-out speed, horse units per millisecond
  function run(from, to, o) {
    o = o || {};
    set(from, o.lap);
    var my = token, onPts = typeof o.onPts === 'function' ? o.onPts : null;
    var mx = Math.max(lap, Math.ceil(Math.max(from, to) / 100) * 100);
    if (mx !== meterMax) buildMeter(mx);
    if (!MOTION) { pts = to; paint(pts); pop(o.label, o.big); return false; }
    if (to <= from) { setTimeout(function () { if (my === token) balk(); }, o.delay || 0); return false; }
    if (onPts) onPts(from);
    var dist = (to - from) * K / HS;                                   // horse units to cover
    var ms = o.ms || clamp(dist / (VMAX * RAREA), 950, 5200);
    setTimeout(function () {
      if (my !== token) return;
      var slow = +window.__DHS_SLOW || 1;   /* __DHS_SLOW: a testing aid (slow motion), never set by the site */
      var dur = ms * slow, t0 = null, prev = 0, phase = 0, velS = 0, prevPts = from, last = [1, 1, 1, 1], settle = 0, BLEND = 260 * slow, SETTLE = 340 * slow;
      horseBox.classList.add('run');
      copyPose(current, P_FROM);
      function step(ts) {
        if (my !== token) return;
        if (t0 === null) { t0 = ts; prev = ts; }
        var el = ts - t0, dt = Math.min(50, ts - prev); prev = ts;
        if (el < dur) {
          var k = el / dur;
          pts = from + (to - from) * runPos(k);
          var v = dt > 0 ? (pts - prevPts) * K / HS / dt * slow : 0;     // horse units per (real-speed) millisecond
          prevPts = pts;
          velS += (clamp(v / VMAX, 0, 1) - velS) * Math.min(1, dt / (90 * slow));
          var D = 0.44 - 0.1 * velS, Ls = 18 + 22 * velS;
          phase += v * D / Ls * dt / slow;                               // a planted hoof moves back exactly as fast as the track
          paint(pts);
          if (onPts) onPts(pts);
          gaitPose(phase % 1, velS, P_GAIT);
          apply(el < BLEND ? mixPose(P_FROM, P_GAIT, smooth(el / BLEND), P_MIX) : P_GAIT);
          effects(velS, pts * K, o.big);
          for (var i = 0; i < 4; i++) {   // a puff of dust as each near hoof strikes
            var L = LEGS[i], p = ((phase - L.o) % 1 + 1) % 1;
            if (p < last[i] && !L.far && velS > .15) dust(L.x + L.xc + Ls / 2, velS);
            last[i] = p;
          }
          raf = requestAnimationFrame(step);
        } else if (!settle) {
          settle = ts; pts = to; paint(pts); if (onPts) onPts(to);
          horseBox.classList.remove('run'); effectsOff(); copyPose(current, P_FROM);
          pop(o.label, o.big);
          raf = requestAnimationFrame(step);
        } else {
          var w = Math.min(1, (ts - settle) / SETTLE);
          apply(mixPose(P_FROM, P_STAND, smooth(w), P_MIX));            // ease back into a square halt
          if (w < 1) raf = requestAnimationFrame(step); else raf = 0;
        }
      }
      raf = requestAnimationFrame(step);
    }, o.delay || 0);
    return true;
  }
  /* no points: the horse plants its hind legs, half rears and tosses its head, then settles */
  function balk() {
    if (!MOTION) return;
    stop();
    var my = token, t0 = null, ms = 1000;
    function step(ts) {
      if (my !== token) return;
      if (t0 === null) t0 = ts;
      var k = Math.min(1, (ts - t0) / ms), a = Math.sin(Math.PI * Math.min(1, k * 1.15)), toss = Math.sin(Math.PI * 4 * k) * a;
      copyPose(P_STAND, P_BALK);
      P_BALK.pr = -8 * a; P_BALK.by = -1.2 * a; P_BALK.nk = -9 * a + 5 * toss; P_BALK.mn = -6 * toss; P_BALK.tl = 10 * a; P_BALK.jr = 5 * a; P_BALK.jy = 0.8 * a;
      for (var i = 0; i < 4; i++) {
        var L = LEGS[i], hx = L.x + L.xc, hy = 0, pa = -28;
        if (L.f) { hx += 5 * a; hy = -11 * a * (L.far ? 0.8 : 1); pa = -28 + 85 * a; }
        var b = toBody(hx, hy, P_BALK.by, P_BALK.pr);
        solve(L, b[0], b[1], pa, P_BALK.legs[i]);
      }
      apply(P_BALK);
      if (k < 1) raf = requestAnimationFrame(step); else { raf = 0; stand(); }
    }
    raf = requestAnimationFrame(step);
  }
  window.DHScene = { set: set, run: run, balk: balk };

  stand();
  layout();
  /* re-lay out on a real resize only: a phone's address bar sliding in and out while scrolling changes the height a little, and rebuilding then made the scene jump */
  var rz = 0, lastW = vw, lastH = window.innerHeight;
  window.addEventListener('resize', function () {
    var w = document.documentElement.clientWidth || window.innerWidth, h = window.innerHeight;
    if (w === lastW && Math.abs(h - lastH) < 160) return;
    lastW = w; lastH = h; cancelAnimationFrame(rz); rz = requestAnimationFrame(layout);
  });
})();
