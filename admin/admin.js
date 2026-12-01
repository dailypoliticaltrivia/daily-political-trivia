/* Daily Political Trivia: admin page (/admin/).
   A month calendar of the daily puzzles. The owner picks any day, sees the automatic pick for every game on that day, and can
   hand-pick ("hard-set") any game for any day from today on, or return it to automatic. A second tab browses the whole question
   database of every game, with a button to use an item on the chosen day.
   Choices are saved to data/schedule.json in the site's GitHub repository through the GitHub API, using a fine-grained GitHub key
   (personal access token) that the owner pastes in. Only a key with write access to this one repository can save, so the page itself
   holds no secret and gives nothing away. Saving makes a commit; the normal "Deploy site" workflow then publishes it (about 2 to 10
   minutes until players see it). The games read the file through assets/schedule.js and check every entry again; anything unusable
   falls back to the automatic pick. Days older than KEEP_DAYS are dropped from the file when saving, so it stays small.
   Security: no innerHTML anywhere (every value is set with textContent); the key is kept in sessionStorage (or localStorage when the
   owner ticks "stay signed in") and is only ever sent to api.github.com, which is also the only outside address the page's CSP allows. */
(function () {
  'use strict';
  /* clickjacking guard: this page must never run inside another site's frame (GitHub Pages cannot send frame-ancestors) */
  if (window.top !== window.self) { try { document.body.hidden = true; document.documentElement.hidden = true; } catch (e) {} return; }
  var REPO = 'dailypoliticaltrivia/daily-political-trivia', BRANCH = 'main', FILE = 'data/schedule.json', API = 'https://api.github.com';
  var KEY = 'dpt.admin.key';
  var FINE_KEY = /^github_pat_[A-Za-z0-9_]{20,}$/;   // only fine-grained keys: a classic ghp_ key can reach every repository on the account
  var TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=Daily%20Political%20Trivia%20admin&description=Saves%20the%20daily%20puzzle%20schedule&target_name=dailypoliticaltrivia&expires_in=30&contents=write';
  var CAUCUS_EPOCH = Date.UTC(2026, 10, 11) / 864e5;   // must match games/caucus-sort/caucus-sort.js
  var DH_COUNT = 7, DH_MIN_ANSWERS = 100;               // must match games/dark-horse/trivia.js (COUNT, MIN_ANSWERS)
  var GRID_MIN_COUNTS = [4, 3, 2];                      // must match the congress game in games/congressional-grid/index.html
  var KEEP_DAYS = 60;                                   // days older than this are dropped from schedule.json when saving
  var FREEZE_DAYS = 14;                                 // must match the default --keep-through of tools/build-caucus-sort.js
  var NEAR_DAYS = 10;                                   // "this question is also used on ..." looks this many days each way
  var PAGE = 50;                                        // database rows shown at a time
  var DIFF = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };
  var GAMES = ['grid', 'darkhorse', 'caucus', 'climb'];
  var TITLE = { grid: 'Congressional Grid', darkhorse: 'Dark Horse', caucus: 'Caucus Sort', climb: 'Capitol Climb' };
  var LETTER = { grid: 'G', darkhorse: 'H', caucus: 'S', climb: 'C' };
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  var root = document.getElementById('adm');

  /* ---------- tiny DOM helper (text only, never HTML) ---------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'open') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    });
    (kids || []).forEach(function (c) { if (c != null && c !== false) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function fmt(n) { return Number(n).toLocaleString('en-US'); }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function same(a, b) { return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b); }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function mod(a, n) { return ((a % n) + n) % n; }

  /* ---------- dates (the admin's local calendar, the same rule the games use) ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parse(s) { var p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return ymd(d); }
  function pretty(s) { return parse(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); }
  function prettyY(s) { return parse(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); }
  function longDate(s) { return parse(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
  function dayNum(s) { var p = s.split('-'); return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); }
  function fromDayNum(n) { var d = new Date(n * 864e5); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  var TODAY = ymd(new Date()), PRUNE_BEFORE = addDays(TODAY, -KEEP_DAYS), FREEZE_END = addDays(TODAY, FREEZE_DAYS);
  function isPast(d) { return d < TODAY; }
  function inFreeze(d) { return d >= TODAY && d <= FREEZE_END; }

  /* ---------- key storage ---------- */
  var token = '';
  function readToken() { try { return sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function storeToken(t, keep) {
    try { sessionStorage.setItem(KEY, t); } catch (e) {}
    try { if (keep) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {}
  }
  function dropToken() { token = ''; try { sessionStorage.removeItem(KEY); localStorage.removeItem(KEY); } catch (e) {} }

  /* ---------- GitHub API ---------- */
  function gh(method, path, body) {
    var headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (body) headers['Content-Type'] = 'application/json';
    return fetch(API + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', referrerPolicy: 'no-referrer' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, ok: r.ok, j: j }; }); });
  }
  function b64ToText(s) { var bin = atob(String(s).replace(/\s/g, '')), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); }
  function textToB64(t) { var u = new TextEncoder().encode(t), bin = ''; for (var i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]); return btoa(bin); }
  function cleanDays(d) {
    var out = {};
    if (d && d.days && typeof d.days === 'object') Object.keys(d.days).forEach(function (k) { var v = d.days[k]; if (DATE_RE.test(k) && v && typeof v === 'object' && !Array.isArray(v)) out[k] = v; });
    return out;
  }
  function readSchedule() {
    return gh('GET', '/repos/' + REPO + '/contents/' + FILE + '?ref=' + BRANCH).then(function (r) {
      if (r.status === 404) return { sha: null, days: {} };
      if (r.status === 401) throw new Error('auth');
      if (!r.ok || typeof r.j.content !== 'string') throw new Error('GitHub answered ' + r.status);
      var d = {}; try { d = JSON.parse(b64ToText(r.j.content)); } catch (e) { d = {}; }
      return { sha: r.j.sha, days: cleanDays(d) };
    });
  }

  /* ---------- loading game data (all from this site) ---------- */
  function getJSON(u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(u + ': ' + r.status); return r.json(); }); }
  function loadScript(src) {
    return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.async = false; s.onload = res; s.onerror = function () { rej(new Error(src)); }; document.head.appendChild(s); });
  }
  var D = {};   // grid, dh, caucus, climb data

  function loadGrid() {
    return loadScript('../games/congressional-grid/data/members.js').then(function () { return loadScript('../games/congressional-grid/categories.js'); }).then(function () {
      var M = (Array.isArray(window.MEMBERS) ? window.MEMBERS : []).filter(function (m) { return m && m.id && m.name; });
      var defs = []; try { defs = (typeof window.CATEGORIES === 'function' ? window.CATEGORIES(M) : []).filter(function (c) { return c && c.key != null && typeof c.test === 'function'; }); } catch (e) { defs = []; }
      var n = M.length, W = Math.max(1, Math.ceil(n / 32));
      var cats = defs.map(function (c, ci) {
        var bits = new Uint32Array(W), cnt = 0;
        for (var i = 0; i < n; i++) { var ok = false; try { ok = !!c.test(M[i]); } catch (e) {} if (ok) { bits[i >>> 5] |= (1 << (i & 31)); cnt++; } }
        return { ix: ci, group: c.group || 'other', key: String(c.key), label: c.label, bits: bits, count: cnt };
      });
      var byKey = {}; cats.forEach(function (c) { byKey[c.key] = c; });
      var groups = []; cats.forEach(function (c) { if (groups.indexOf(c.group) < 0) groups.push(c.group); });
      var pools = {}; groups.forEach(function (g) { pools[g] = cats.filter(function (c) { return c.group === g; }); });
      var memo = {};
      function popcnt(x) { x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24); }
      function overlap(a, b) {
        var k = a.ix * cats.length + b.ix; if (memo[k] != null) return memo[k];
        var v = 0; for (var w = 0; w < W; w++) { var x = a.bits[w] & b.bits[w]; if (x) v += popcnt(x); }
        memo[k] = memo[b.ix * cats.length + a.ix] = v; return v;
      }
      D.grid = { cats: cats, byKey: byKey, groups: groups, pools: pools, overlap: overlap };
    });
  }
  /* The automatic grid for a date: a faithful copy of makeGrid()/gridFor() in games/congressional-grid/index.html (congress game). */
  function gHash(s) { var hh = 1779033703 ^ s.length; for (var i = 0; i < s.length; i++) { hh = Math.imul(hh ^ s.charCodeAt(i), 3432918353); hh = hh << 13 | hh >>> 19; } return function () { hh = Math.imul(hh ^ hh >>> 16, 2246822507); hh = Math.imul(hh ^ hh >>> 13, 3266489909); return (hh ^= hh >>> 16) >>> 0; }; }
  function gRng(seed) { var a = gHash(seed)(); return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function makeGrid(seed) {
    var G = D.grid, rnd = gRng(seed);
    function pickCat() { var g = rnd() < 0.18 && G.pools.state ? 'state' : G.groups[Math.floor(rnd() * G.groups.length)]; var pool = G.pools[g] || []; return pool[Math.floor(rnd() * pool.length)] || null; }
    for (var mi = 0; mi < GRID_MIN_COUNTS.length; mi++) {
      var minCount = GRID_MIN_COUNTS[mi];
      for (var t = 0; t < 6000; t++) {
        var six = [], guard = 0;
        while (six.length < 6 && guard++ < 50) { var c = pickCat(); if (c && six.indexOf(c) < 0) six.push(c); }
        if (six.length < 6) continue;
        var gs = {}; six.forEach(function (x) { gs[x.group] = 1; });
        if (Object.keys(gs).length < 4) continue;
        if (six.filter(function (x) { return x.group === 'state'; }).length > 1) continue;
        var rows = six.slice(0, 3), cols = six.slice(3), ok = true;
        for (var r = 0; r < 3 && ok; r++) for (var k = 0; k < 3; k++) if (G.overlap(rows[r], cols[k]) < minCount) { ok = false; break; }
        if (ok) return { rows: rows.map(function (x) { return x.key; }), cols: cols.map(function (x) { return x.key; }) };
      }
    }
    return null;
  }
  function autoGrid(date) { var g = makeGrid(date); for (var k = 2; !g && k <= 4; k++) g = makeGrid(date + '#' + k); return g; }

  function loadDH() {
    return getJSON('../games/dark-horse/data/index.json').then(function (ix) {
      var seen = {}, rows = [];
      (ix && Array.isArray(ix.q) ? ix.q : []).forEach(function (r) {
        if (r && typeof r.id === 'string' && typeof r.c === 'string' && (r.d === 1 || r.d === 2 || r.d === 3) && typeof r.f === 'string' && r.f && r.n >= DH_MIN_ANSWERS && !seen[r.id]) {
          seen[r.id] = 1; rows.push({ id: r.id, category: r.c, difficulty: r.d, prompt: r.p || '', n: r.n || 0, broad: !!r.b, f: r.f });
        }
      });
      rows.sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
      var byId = {}, cats = {}; rows.forEach(function (x) { byId[x.id] = x; cats[x.category] = (cats[x.category] || 0) + 1; });
      D.dh = { pool: rows, byId: byId, cats: Object.keys(cats).sort(), api: null };
      /* the game's own dailySet(), so the automatic set shown here is exactly what players get (the file does not start the game) */
      window.__DH_NO_BOOT = true;
      window.__DH_EXPOSE = function (a) { D.dh.api = a; };
      return loadScript('../games/dark-horse/trivia.js').catch(function () {});
    });
  }
  function autoDH(date) { try { return D.dh.api ? D.dh.api.dailySet(D.dh.pool, date).map(function (x) { return x.id; }) : null; } catch (e) { return null; } }

  function loadCaucus() {
    return getJSON('../games/caucus-sort/data/puzzles.json').then(function (d) {
      var ps = Array.isArray(d && d.puzzles) ? d.puzzles : [], byId = {};
      ps.forEach(function (p, i) { byId[p.id] = i; });
      D.caucus = { puzzles: ps, byId: byId };
    });
  }
  function autoCaucus(date) { var n = D.caucus.puzzles.length; return n ? D.caucus.puzzles[mod(dayNum(date) - CAUCUS_EPOCH, n)].id : null; }
  /* the days near `date` on which the automatic rotation shows puzzle `id` (the rotation repeats every puzzles.length days) */
  function caucusAutoDays(id, date) {
    var i = D.caucus.byId[id], n = D.caucus.puzzles.length; if (i == null || !n) return [];
    var k = dayNum(date) - CAUCUS_EPOCH, prev = k - mod(k - i, n), out = [];
    [prev - n, prev, prev + n].forEach(function (x) { if (x + CAUCUS_EPOCH !== dayNum(date)) out.push(fromDayNum(x + CAUCUS_EPOCH)); });
    return out;
  }
  function nextCaucusAuto(id) { var ds = caucusAutoDays(id, addDays(TODAY, -1)).filter(function (d) { return d >= TODAY; }).sort(); return ds[0] || null; }

  function loadClimb() {
    return loadScript('../games/capitol-climb/dcj-core.js').then(function () {
      return Promise.all([getJSON('../games/capitol-climb/data/stops.json'), getJSON('../games/capitol-climb/data/manifest.json')]);
    }).then(function (a) {
      var stops = a[0].stops || [], set = {}, byStop = {};
      stops.forEach(function (s) { set[s.id] = 1; byStop[s.id] = s; });
      return Promise.all((a[1].banks || []).map(function (f) { return getJSON('../games/capitol-climb/data/' + encodeURIComponent(f)).catch(function () { return null; }); })).then(function (banks) {
        var Core = window.DCJCore, pool = Core.mergeBanks(banks, set), byId = {};
        pool.forEach(function (q) { byId[q.id] = q; });
        D.climb = { core: Core, stops: stops, stopById: byStop, pool: pool, byId: byId, max: Core.ROUTE_LEN, periods: Core.PERIODS || [] };
      });
    });
  }
  function autoClimb(date) { try { var r = D.climb.core.pickJourney(D.climb.pool, D.climb.stops, date); return r.ids.map(function (id, i) { return { q: id, s: r.stops[i] }; }); } catch (e) { return null; } }
  function periodName(p) { var x = D.climb.periods[p]; return x ? x.name + ' (' + x.years + ')' : 'period ' + p; }
  function climbStops(q) { return q.stops.filter(function (s) { return D.climb.stopById[s]; }); }

  var AUTO = { grid: autoGrid, darkhorse: autoDH, caucus: autoCaucus, climb: autoClimb };
  var autoMemo = {};
  function auto(game, date) { var k = game + '|' + date; if (!has(autoMemo, k)) autoMemo[k] = AUTO[game](date); return autoMemo[k]; }

  /* ---------- state ---------- */
  function freshState() {
    var t = parse(TODAY);
    return { date: TODAY, vy: t.getFullYear(), vm: t.getMonth(), days: {}, saved: {}, sha: null, touched: {}, freezeOK: {}, msg: '', msgKind: '', picker: null, pending: null, saving: false, tab: 'cal',
      br: { game: 'darkhorse', q: '', f: {}, limit: PAGE } };
  }
  var S = freshState();
  function custom(game, date) { var e = S.days[date || S.date]; return has(e, game) ? e[game] : null; }
  function setCustom(game, v, date) {
    date = date || S.date;
    var e = S.days[date] || (S.days[date] = {});
    if (v == null) delete e[game]; else e[game] = v;
    if (!Object.keys(e).length) delete S.days[date];
    S.touched[date] = 1; S.msg = ''; S.msgKind = ''; render();
  }
  function clearDay(date) { delete S.days[date]; S.touched[date] = 1; S.picker = null; S.pending = null; S.msg = ''; S.msgKind = ''; render(); }
  function changedDates() { return Object.keys(S.touched).filter(function (d) { return !same(S.days[d], S.saved[d]); }).sort(); }
  function startFor(game, date) {
    var a = auto(game, date);
    if (game === 'grid') return a ? { rows: a.rows.slice(), cols: a.cols.slice() } : { rows: ['', '', ''], cols: ['', '', ''] };
    if (game === 'caucus') return a;
    return a ? clone(a) : [];
  }
  /* what players get for a game on a date: the hand-picked entry when the game would accept it, else the automatic pick */
  function valid(game, v) { try { return v != null && CHECK[game](v).err.length === 0; } catch (e) { return false; } }
  function effective(game, date, days) { var e = (days || S.days)[date], v = has(e, game) ? e[game] : null; return valid(game, v) ? v : auto(game, date); }
  function itemsOf(game, v) {
    if (v == null) return [];
    if (game === 'caucus') return [v];
    if (game === 'darkhorse') return Array.isArray(v) ? v : [];
    if (game === 'climb') return Array.isArray(v) ? v.map(function (x) { return x && x.q; }) : [];
    return Array.isArray(v.rows) && Array.isArray(v.cols) ? v.rows.concat(v.cols) : [];
  }

  /* Caucus Sort's 14-day freeze: the puzzle a player gets on any day up to FREEZE_DAYS ahead is treated as published (the puzzle
     generator also keeps those days unchanged). Changing it needs an explicit confirmation; past days cannot be changed at all. */
  function freezeHit(date) { return inFreeze(date) && effective('caucus', date) !== effective('caucus', date, S.saved); }
  function freezeKey(date) { return date + '|' + effective('caucus', date); }

  /* ---------- validation (the games re-check; this tells the admin before saving) ---------- */
  function checkGrid(e) {
    var G = D.grid, err = [], warn = [];
    var keys = (e && Array.isArray(e.rows) && Array.isArray(e.cols) && e.rows.length === 3 && e.cols.length === 3) ? e.rows.concat(e.cols) : [];
    if (keys.length !== 6 || keys.some(function (k) { return !G.byKey[k]; })) err.push('Choose all six categories.');
    else if (new Set(keys).size !== 6) err.push('Each category can only be used once.');
    else {
      var lo = 99;
      for (var r = 0; r < 3; r++) for (var c = 3; c < 6; c++) lo = Math.min(lo, G.overlap(G.byKey[keys[r]], G.byKey[keys[c]]));
      if (lo < 2) err.push('Every square needs at least 2 possible answers.');
      else if (lo < 4) warn.push('Some squares have only ' + lo + ' possible answers (the automatic grid needs 4 when it can).');
    }
    return { err: err, warn: warn };
  }
  function checkDH(e) {
    var err = [], warn = [], cats = {};
    if (!Array.isArray(e) || e.length !== DH_COUNT || e.some(function (id) { return !D.dh.byId[id]; })) err.push('Choose all ' + DH_COUNT + ' questions.');
    else if (new Set(e).size !== DH_COUNT) err.push('Each question can only be used once.');
    else {
      e.forEach(function (id) { var c = D.dh.byId[id].category; cats[c] = (cats[c] || 0) + 1; });
      var rep = Object.keys(cats).filter(function (c) { return cats[c] > 1; });
      if (rep.length) warn.push('More than one question from: ' + rep.join(', ') + '.');
    }
    return { err: err, warn: warn };
  }
  function checkCaucus(e) { return { err: typeof e === 'string' && D.caucus.byId[e] != null ? [] : ['Choose a puzzle.'], warn: [] }; }
  function checkClimb(e) {
    var C = D.climb, err = [], warn = [], seen = {};
    if (!Array.isArray(e) || e.length < 5 || e.length > C.max) err.push('A route needs 5 to ' + C.max + ' stops.');
    (Array.isArray(e) ? e : []).forEach(function (it, i) {
      var q = it && C.byId[it.q];
      if (!q || !C.stopById[it.s] || q.stops.indexOf(it.s) < 0) err.push('Stop ' + (i + 1) + ' is not usable.');
      else if (seen[q.id]) err.push('Stop ' + (i + 1) + ' repeats a question.');
      if (q) seen[q.id] = 1;
      if (i && it && e[i - 1] && e[i - 1].s === it.s) warn.push('Stops ' + i + ' and ' + (i + 1) + ' are at the same place.');
    });
    if (Array.isArray(e) && e.length && e.length < C.max) warn.push('The automatic route has ' + C.max + ' stops; this one has ' + e.length + '.');
    return { err: err, warn: warn };
  }
  var CHECK = { grid: checkGrid, darkhorse: checkDH, caucus: checkCaucus, climb: checkClimb };

  /* other days near `date` (and any hand-picked day) that already use some of the same questions */
  function repeats(game, date, v) {
    if (game === 'grid') return [];
    var mine = itemsOf(game, v), out = [], seenD = {};
    if (!mine.length) return out;
    function hit(d, kind) {
      if (seenD[d] || d === date) return;
      var theirs = itemsOf(game, effective(game, d)), n = mine.filter(function (x) { return theirs.indexOf(x) >= 0; }).length;
      if (n) { seenD[d] = 1; out.push({ d: d, n: n, kind: kind }); }
    }
    Object.keys(S.days).forEach(function (d) { if (has(S.days[d], game)) hit(d, 'set'); });
    for (var k = -NEAR_DAYS; k <= NEAR_DAYS; k++) hit(addDays(date, k), 'auto');
    if (game === 'caucus') caucusAutoDays(v, date).forEach(function (d) { if (Math.abs(dayNum(d) - dayNum(date)) <= 366) hit(d, 'auto'); });
    return out.sort(function (a, b) { return a.d < b.d ? -1 : 1; });
  }
  function repeatText(game, list) {
    var noun = game === 'caucus' ? 'This puzzle' : game === 'darkhorse' ? 'question' : 'stop';
    return list.slice(0, 6).map(function (r) {
      var when = prettyY(r.d) + (r.kind === 'set' ? ' (hand-picked)' : '');
      return game === 'caucus' ? noun + ' is also played on ' + when + '.' : r.n + ' ' + noun + (r.n > 1 ? 's' : '') + ' also played on ' + when + '.';
    });
  }

  function problems() {
    var out = [];
    changedDates().forEach(function (d) {
      var e = S.days[d];
      if (e) GAMES.forEach(function (g) { if (e[g] != null && CHECK[g](e[g]).err.length) out.push(TITLE[g] + ' on ' + pretty(d)); });
      if (freezeHit(d) && !S.freezeOK[freezeKey(d)]) out.push('confirm the Caucus Sort change on ' + pretty(d));
    });
    return out;
  }

  /* ---------- picker (search a list, pick one) ---------- */
  function picker(opts) {
    var q = h('input', { type: 'search', placeholder: opts.placeholder || 'Search', 'aria-label': 'Search' });
    var filters = (opts.filters || []).map(function (f) {
      return h('select', { 'aria-label': f.label }, f.options.map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    });
    var res = h('div', { class: 'res', role: 'list' });
    function run() {
      clear(res);
      var vals = filters.map(function (s) { return s.value; });
      var items = opts.search(q.value.trim().toLowerCase(), vals), shown = items.slice(0, 80);
      if (!items.length) res.appendChild(h('p', { class: 'adm-small', text: 'Nothing matches.' }));
      shown.forEach(function (it) {
        res.appendChild(h('button', { type: 'button', class: 'adm-pick', role: 'listitem', onclick: function () { S.picker = null; opts.onPick(it.value); } }, [it.label, h('small', { text: it.sub || '' })]));
      });
      if (items.length > shown.length) res.appendChild(h('p', { class: 'adm-small', text: 'Showing 80 of ' + fmt(items.length) + '. Type to narrow it down.' }));
    }
    q.addEventListener('input', run); filters.forEach(function (s) { s.addEventListener('change', run); });
    var box = h('div', { class: 'adm-picker' }, [
      h('div', { class: 'adm-head' }, [h('h3', { text: opts.title }), h('button', { type: 'button', class: 'adm-mini', text: 'Cancel', onclick: function () { S.picker = null; render(); } })]),
      h('div', { class: 'adm-grid-sel' }, [q].concat(filters)), res
    ]);
    run(); setTimeout(function () { try { q.focus(); } catch (e) {} }, 0);
    return box;
  }
  var DIFF_OPTS = [['', 'Any difficulty'], ['1', 'Easy'], ['2', 'Medium'], ['3', 'Hard']];
  function dhCatOpts() { return [['', 'Any category']].concat(D.dh.cats.map(function (c) { return [c, c]; })); }
  function placeOpts() { return [['', 'Any place']].concat(D.climb.stops.map(function (s) { return [s.id, s.name]; })); }
  function periodOpts() { var o = [['', 'Any period']]; for (var p = 1; p <= 9; p++) if (D.climb.periods[p]) o.push([String(p), p + '. ' + periodName(p)]); return o; }
  function groupName(g) { return g.charAt(0).toUpperCase() + g.slice(1); }

  /* "Use on this day" from the database tab: the chosen item waits here until the admin picks which slot it replaces */
  function pendingBanner(game) {
    if (!S.pending || S.pending.game !== game) return null;
    return h('div', { class: 'adm-pending', role: 'status' }, [
      h('p', null, [h('strong', { text: 'From the database: ' }), S.pending.label]),
      h('p', { class: 'adm-small', text: S.pending.hint }),
      h('div', { class: 'row' }, [h('button', { type: 'button', class: 'adm-mini', text: 'Cancel', onclick: function () { S.pending = null; render(); } })])
    ]);
  }
  function takePending(game) { var p = S.pending; S.pending = null; return p && p.game === game ? p.value : null; }

  /* ---------- game cards ---------- */
  function li(t, m, acts, extra) {
    return h('li', null, [h('div', null, [h('div', { class: 't', text: t }), m ? h('div', { class: 'm', text: m }) : null].concat(extra || [])), acts && acts.length ? h('div', { class: 'acts' }, acts) : null]);
  }
  function card(game, view, editView) {
    var date = S.date, cur = custom(game), on = cur != null, past = isPast(date), a = auto(game, date);
    var head = h('div', { class: 'adm-head' }, [h('h2', { text: TITLE[game] }), h('span', { class: 'adm-badge' + (on ? ' on' : ''), text: on ? 'Hand-picked' : 'Automatic' })]);
    var body = [head];
    if (!on) {
      body.push(h('p', { class: 'adm-small', text: (past ? 'Automatic pick that day' : 'Automatic pick for ' + pretty(date)) + ':' }));
      body.push(a ? view(a) : h('p', { class: 'adm-note', text: 'The automatic pick could not be worked out here.' }));
      if (!past) body.push(h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn ghost', text: 'Hand-pick this game', onclick: function () { S.picker = null; S.pending = null; setCustom(game, startFor(game, date)); } })]));
    } else if (past) {
      body.push(view(cur));
    } else {
      var pb = pendingBanner(game); if (pb) body.push(pb);
      body.push(editView(cur));
      var ck = CHECK[game](cur);
      ck.err.forEach(function (m) { body.push(h('p', { class: 'adm-err', text: m })); });
      ck.warn.forEach(function (m) { body.push(h('p', { class: 'adm-warn', text: m })); });
      if (!ck.err.length) repeatText(game, repeats(game, date, cur)).forEach(function (m) { body.push(h('p', { class: 'adm-warn', text: m })); });
      if (a) body.push(h('details', { class: 'adm-auto' }, [h('summary', { text: 'Show the automatic pick for this day' }), view(a)]));
      body.push(h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn ghost', text: 'Back to automatic', onclick: function () { S.picker = null; S.pending = null; setCustom(game, null); } })]));
    }
    if (game === 'caucus' && !past) {
      var fz = freezeHit(date);
      if (fz) {
        var k = freezeKey(date);
        var box = h('input', { type: 'checkbox', id: 'adm-freeze', checked: !!S.freezeOK[k], onchange: function () { if (box.checked) S.freezeOK[k] = 1; else delete S.freezeOK[k]; render(); } });
        body.push(h('div', { class: 'adm-freeze' }, [
          h('p', { class: 'adm-warn', text: date === TODAY
            ? 'Today’s Caucus Sort puzzle is already live. Players who already started keep the old puzzle, so people will be playing two different puzzles today.'
            : 'Caucus Sort puzzles are locked in ' + FREEZE_DAYS + ' days ahead. This replaces the puzzle already set for ' + pretty(date) + '.' }),
          h('div', { class: 'row' }, [box, h('label', { for: 'adm-freeze', text: 'Yes, replace the locked-in puzzle for this day' })])
        ]));
      } else if (inFreeze(date)) body.push(h('p', { class: 'adm-small', text: 'This day is inside the ' + FREEZE_DAYS + '-day lock for Caucus Sort; changing its puzzle will ask you to confirm.' }));
    }
    return h('section', { class: 'adm-card', id: 'card-' + game, 'aria-label': TITLE[game] }, body);
  }

  /* Congressional Grid */
  function gridTable(rows, cols) {
    var G = D.grid;
    var head = h('tr', null, [h('th', { text: '' })].concat(cols.map(function (k) { return h('th', { scope: 'col', text: G.byKey[k] ? G.byKey[k].label : '—' }); })));
    var trs = rows.map(function (rk) {
      return h('tr', null, [h('th', { scope: 'row', text: G.byKey[rk] ? G.byKey[rk].label : '—' })].concat(cols.map(function (ck) {
        var v = G.byKey[rk] && G.byKey[ck] ? G.overlap(G.byKey[rk], G.byKey[ck]) : null;
        return h('td', { class: v == null ? '' : v < 2 ? 'lo' : v < 4 ? 'mid' : '', text: v == null ? '' : fmt(v) });
      })));
    });
    return h('table', { class: 'adm-cells' }, [h('caption', { class: 'adm-small', text: 'Number of members who fit each square' }), h('thead', null, [head]), h('tbody', null, trs)]);
  }
  var SLOT = ['Row 1', 'Row 2', 'Row 3', 'Column 1', 'Column 2', 'Column 3'];
  function gridCard() {
    return card('grid', function (v) {
      return h('div', null, [h('p', { class: 'adm-small', text: 'The main Congress grid (Presidents and state grids stay automatic).' }), gridTable(v.rows, v.cols)]);
    }, function (cur) {
      var G = D.grid, all = cur.rows.concat(cur.cols);
      function put(idx, key) { var keys = all.slice(); keys[idx] = key; setCustom('grid', { rows: keys.slice(0, 3), cols: keys.slice(3) }); }
      function sel(idx) {
        var s = h('select', { 'aria-label': SLOT[idx], onchange: function () { put(idx, s.value); } }, [h('option', { value: '', text: 'Choose…' })].concat(G.groups.map(function (g) {
          return h('optgroup', { label: groupName(g) }, G.pools[g].slice().sort(function (a, b) { return a.label < b.label ? -1 : 1; }).map(function (c) {
            return h('option', { value: c.key, text: c.label + ' (' + fmt(c.count) + ')', selected: c.key === all[idx] });
          }));
        })));
        var kids = [h('label', { text: SLOT[idx] }), s];
        if (S.pending && S.pending.game === 'grid') kids.push(h('button', { type: 'button', class: 'adm-mini adm-put', text: 'Put it here', onclick: function () { put(idx, takePending('grid')); } }));
        return h('div', null, kids);
      }
      return h('div', null, [
        h('p', { class: 'adm-small', text: 'Pick three rows and three columns for the main Congress grid. The table shows how many members fit each square.' }),
        h('div', { class: 'adm-grid-sel' }, [0, 1, 2, 3, 4, 5].map(sel)),
        gridTable(cur.rows, cur.cols)
      ]);
    });
  }

  /* Dark Horse */
  function dhMeta(x) { return DIFF[x.difficulty] + ' · ' + x.category + ' · ' + fmt(x.n) + ' answers'; }
  function dhLine(id) { var x = D.dh.byId[id]; return x ? { t: x.prompt || x.id, m: dhMeta(x) } : { t: id + ' (no longer available)', m: '' }; }
  function dhCard() {
    return card('darkhorse', function (v) {
      return h('ol', { class: 'adm-list' }, v.map(function (id, i) { var l = dhLine(id); return li((i + 1) + '. ' + l.t, l.m); }));
    }, function (cur) {
      var pend = S.pending && S.pending.game === 'darkhorse';
      var list = h('ol', { class: 'adm-list' }, cur.map(function (id, i) {
        var l = dhLine(id);
        return li((i + 1) + '. ' + l.t, l.m, [pend
          ? h('button', { type: 'button', class: 'adm-mini adm-put', text: 'Replace with it', onclick: function () { var n = cur.slice(); n[i] = takePending('darkhorse'); setCustom('darkhorse', n); } })
          : h('button', { type: 'button', class: 'adm-mini', text: 'Change', onclick: function () { S.picker = { game: 'darkhorse', i: i }; render(); } })]);
      }));
      var out = [h('p', { class: 'adm-small', text: 'Players see these easiest first. Use Change to swap any question.' }), list];
      if (S.picker && S.picker.game === 'darkhorse') {
        var at = S.picker.i;
        out.push(picker({
          title: 'Choose question ' + (at + 1), placeholder: 'Search questions or categories',
          filters: [{ label: 'Difficulty', options: DIFF_OPTS }, { label: 'Category', options: dhCatOpts() }],
          search: function (q, f) {
            return D.dh.pool.filter(function (x) {
              return cur.indexOf(x.id) < 0 && (!f[0] || String(x.difficulty) === f[0]) && (!f[1] || x.category === f[1]) && (!q || (x.prompt + ' ' + x.category + ' ' + x.id).toLowerCase().indexOf(q) >= 0);
            }).map(function (x) { return { value: x.id, label: x.prompt || x.id, sub: dhMeta(x) }; });
          },
          onPick: function (id) { var n = cur.slice(); n[at] = id; setCustom('darkhorse', n); }
        }));
      }
      return h('div', null, out);
    });
  }

  /* Caucus Sort */
  function caucusGroups(p) {
    return h('ol', { class: 'adm-list' }, p.g.map(function (g) { return li(g.t, g.p.map(function (x) { return x[0]; }).join(', ')); }));
  }
  function caucusView(id) {
    var i = D.caucus.byId[id], p = D.caucus.puzzles[i];
    if (!p) return h('p', { class: 'adm-note', text: 'No puzzle chosen.' });
    return h('div', null, [h('p', { class: 't', text: 'Puzzle #' + (i + 1) + ' (' + p.id + ')' }), caucusGroups(p)]);
  }
  function caucusCard() {
    return card('caucus', caucusView, function (cur) {
      var out = [caucusView(cur), h('div', { class: 'row' }, [h('button', { type: 'button', class: 'adm-mini', text: 'Choose a different puzzle', onclick: function () { S.picker = { game: 'caucus' }; render(); } })])];
      if (S.picker && S.picker.game === 'caucus') {
        out.push(picker({
          title: 'Choose a puzzle', placeholder: 'Search group names or people',
          search: function (q) {
            return D.caucus.puzzles.map(function (p, i) { return { p: p, i: i }; }).filter(function (o) {
              return !q || (o.p.id + ' ' + o.p.g.map(function (g) { return g.t + ' ' + g.p.map(function (x) { return x[0]; }).join(' '); }).join(' ')).toLowerCase().indexOf(q) >= 0;
            }).map(function (o) { return { value: o.p.id, label: 'Puzzle #' + (o.i + 1), sub: o.p.g.map(function (g) { return g.t; }).join(' · ') }; });
          },
          onPick: function (id) { setCustom('caucus', id); }
        }));
      }
      return h('div', null, out);
    });
  }

  /* Capitol Climb */
  function climbMeta(q, sid) { var s = D.climb.stopById[sid]; return (s ? s.name : sid) + ' · ' + DIFF[q.difficulty] + ' · ' + periodName(q.period); }
  function climbLine(it) {
    var q = it && D.climb.byId[it.q];
    return q ? { t: q.q, m: climbMeta(q, it.s) } : { t: (it && it.q) + ' (no longer available)', m: '' };
  }
  function climbCard() {
    var C = D.climb;
    return card('climb', function (v) {
      return h('ol', { class: 'adm-list' }, v.map(function (it, i) { var l = climbLine(it); return li((i + 1) + '. ' + l.t, l.m); }));
    }, function (cur) {
      function upd(n) { setCustom('climb', n); }
      var pend = S.pending && S.pending.game === 'climb';
      var list = h('ol', { class: 'adm-list' }, cur.map(function (it, i) {
        var l = climbLine(it), q = C.byId[it.q], places = q ? climbStops(q) : [], extra = [];
        if (places.length > 1) {
          var ps = h('select', { class: 'adm-place', 'aria-label': 'Place for stop ' + (i + 1), onchange: function () { var n = clone(cur); n[i].s = ps.value; upd(n); } },
            places.map(function (s) { return h('option', { value: s, text: 'Asked at: ' + C.stopById[s].name, selected: s === it.s }); }));
          extra.push(ps);
        }
        var acts = pend ? [h('button', { type: 'button', class: 'adm-mini adm-put', text: 'Replace with it', onclick: function () { var n = clone(cur); n[i] = takePending('climb'); upd(n); } })] : [
          h('button', { type: 'button', class: 'adm-mini', text: '↑', 'aria-label': 'Move stop ' + (i + 1) + ' up', disabled: i === 0, onclick: function () { var n = cur.slice(); var t = n[i - 1]; n[i - 1] = n[i]; n[i] = t; upd(n); } }),
          h('button', { type: 'button', class: 'adm-mini', text: '↓', 'aria-label': 'Move stop ' + (i + 1) + ' down', disabled: i === cur.length - 1, onclick: function () { var n = cur.slice(); var t = n[i + 1]; n[i + 1] = n[i]; n[i] = t; upd(n); } }),
          h('button', { type: 'button', class: 'adm-mini', text: 'Change', onclick: function () { S.picker = { game: 'climb', i: i }; render(); } }),
          h('button', { type: 'button', class: 'adm-mini', text: 'Remove', disabled: cur.length <= 5, onclick: function () { var n = cur.slice(); n.splice(i, 1); S.picker = null; upd(n); } })
        ];
        return li((i + 1) + '. ' + l.t, l.m, acts, extra);
      }));
      var out = [h('p', { class: 'adm-small', text: 'Easy stops usually come first and hard ones last. Each question is asked at one of its own places on the map.' }), list,
        h('div', { class: 'row' }, [pend
          ? h('button', { type: 'button', class: 'adm-mini adm-put', text: 'Add it at the end', disabled: cur.length >= C.max, onclick: function () { var n = clone(cur); n.push(takePending('climb')); upd(n); } })
          : h('button', { type: 'button', class: 'adm-mini', text: 'Add a stop', disabled: cur.length >= C.max, onclick: function () { S.picker = { game: 'climb', i: cur.length }; render(); } })])];
      if (S.picker && S.picker.game === 'climb') {
        var at = S.picker.i, used = {};
        cur.forEach(function (it) { used[it.q] = 1; });
        out.push(picker({
          title: at < cur.length ? 'Choose stop ' + (at + 1) : 'Add stop ' + (at + 1), placeholder: 'Search questions',
          filters: [{ label: 'Place', options: placeOpts() }, { label: 'Difficulty', options: DIFF_OPTS }, { label: 'Period', options: periodOpts() }],
          search: function (q, f) {
            return C.pool.filter(function (x) {
              return !used[x.id] && (!f[0] || x.stops.indexOf(f[0]) >= 0) && (!f[1] || String(x.difficulty) === f[1]) && (!f[2] || String(x.period) === f[2]) && (!q || (x.q + ' ' + x.id).toLowerCase().indexOf(q) >= 0);
            }).map(function (x) {
              var old = cur[at], sid = f[0] || (old && x.stops.indexOf(old.s) >= 0 ? old.s : climbStops(x)[0]);   // keep the current place when the new question belongs there too
              return { value: { q: x.id, s: sid }, label: x.q, sub: climbMeta(x, sid) };
            });
          },
          onPick: function (v) { var n = cur.slice(); n[at] = v; upd(n); }
        }));
      }
      return h('div', null, out);
    });
  }

  /* ---------- calendar ---------- */
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function gamesSet(d) { var e = S.days[d]; return e ? GAMES.filter(function (g) { return has(e, g); }) : []; }
  function pickDay(d) {
    S.date = d; S.picker = null; S.pending = null;
    var p = parse(d); S.vy = p.getFullYear(); S.vm = p.getMonth();
    render('[data-date="' + d + '"]');
  }
  function shiftMonth(n) { var m = S.vm + n; S.vy += Math.floor(m / 12); S.vm = mod(m, 12); render(n < 0 ? '#adm-prev' : '#adm-next'); }
  function calendar() {
    var y = S.vy, m = S.vm, startDow = new Date(y, m, 1).getDay(), nDays = new Date(y, m + 1, 0).getDate(), chg = changedDates();
    var cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(function (w) { return h('div', { class: 'adm-dow', 'aria-hidden': 'true', text: w.charAt(0) }); });
    for (var b = 0; b < startDow; b++) cells.push(h('div', { class: 'adm-blank', 'aria-hidden': 'true' }));
    for (var dd = 1; dd <= nDays; dd++) {
      var d = y + '-' + pad(m + 1) + '-' + pad(dd), set = gamesSet(d), dirty = chg.indexOf(d) >= 0;
      var cls = 'adm-day' + (isPast(d) ? ' past' : '') + (d === TODAY ? ' today' : '') + (set.length ? ' set' : '') + (dirty ? ' chg' : '') + (inFreeze(d) ? ' frz' : '');
      var label = longDate(d) + (d === TODAY ? ', today' : '') + (set.length ? ', hand-picked: ' + set.map(function (g) { return TITLE[g]; }).join(', ') : ', automatic') + (dirty ? ', not saved yet' : '');
      cells.push(h('button', { type: 'button', class: cls, 'data-date': d, 'aria-pressed': String(d === S.date), 'aria-label': label, onclick: (function (x) { return function () { pickDay(x); }; })(d) }, [
        h('span', { class: 'n', text: String(dd) }),
        h('span', { class: 'mk', 'aria-hidden': 'true' }, set.map(function (g) { return h('span', { text: LETTER[g] }); })),
        dirty ? h('span', { class: 'dot', 'aria-hidden': 'true' }) : null
      ]));
    }
    var upcoming = Object.keys(S.days).filter(function (d) { return d >= TODAY && gamesSet(d).length; }).sort();
    return h('section', { class: 'adm-card adm-calcard', 'aria-label': 'Calendar' }, [
      h('div', { class: 'adm-calhead' }, [
        h('button', { type: 'button', class: 'adm-mini', id: 'adm-prev', text: '‹', 'aria-label': 'Previous month', onclick: function () { shiftMonth(-1); } }),
        h('h2', { 'aria-live': 'polite', text: MONTHS[m] + ' ' + y }),
        h('button', { type: 'button', class: 'adm-mini', id: 'adm-next', text: '›', 'aria-label': 'Next month', onclick: function () { shiftMonth(1); } }),
        h('button', { type: 'button', class: 'adm-mini', text: 'Today', onclick: function () { pickDay(TODAY); } })
      ]),
      h('div', { class: 'adm-cal' }, cells),
      h('p', { class: 'adm-small adm-legend', text: 'Letters show hand-picked games: G Grid · H Dark Horse · S Caucus Sort · C Capitol Climb. A dot means not saved yet. Days without letters are automatic. Dashed days are inside the ' + FREEZE_DAYS + '-day Caucus Sort lock.' }),
      upcoming.length ? h('div', { class: 'adm-upcoming' }, [h('span', { class: 'adm-small', text: 'Hand-picked days ahead: ' })].concat(upcoming.slice(0, 30).map(function (d) {
        return h('button', { type: 'button', class: 'adm-chip', 'aria-pressed': String(d === S.date), onclick: function () { pickDay(d); } }, [pretty(d) + ' · ' + gamesSet(d).map(function (g) { return LETTER[g]; }).join('')]);
      }))) : null
    ]);
  }

  function dayPanel() {
    var d = S.date, set = gamesSet(d), past = isPast(d), out = [];
    out.push(h('div', { class: 'adm-head adm-dayhead' }, [
      h('h2', { id: 'adm-dayname', text: longDate(d) + (d === TODAY ? ' (today)' : '') }),
      h('span', { class: 'adm-badge' + (set.length ? ' on' : ''), text: set.length ? set.length + ' of 4 hand-picked' : 'All automatic' })
    ]));
    if (past) out.push(h('p', { class: 'adm-small', text: 'This day is over, so it can no longer be changed. Automatic picks are worked out from the current question lists, so they can differ slightly from what was played if questions were added or removed since.' + (d < PRUNE_BEFORE ? ' Days more than ' + KEEP_DAYS + ' days old are no longer kept in the schedule file.' : '') }));
    else if (d === TODAY) out.push(h('p', { class: 'adm-small', text: 'Changes to today only reach players who have not started that game yet; anyone who already began keeps the puzzle they started.' }));
    else out.push(h('p', { class: 'adm-small', text: 'Automatic picks for future days can change if questions are added to or removed from a game before then. Hand-picked games stay exactly as you set them.' }));
    if (set.length && !past) out.push(h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn ghost', text: 'Return this whole day to automatic', onclick: function () { if (window.confirm('Return every game on ' + pretty(d) + ' to its automatic pick?')) clearDay(d); } })]));
    var wrap = h('div', { class: 'adm-day-panel' }, [h('section', { class: 'adm-card adm-daycard', 'aria-labelledby': 'adm-dayname' }, out)]);
    [gridCard, dhCard, caucusCard, climbCard].forEach(function (f) {
      try { wrap.appendChild(f()); } catch (e) { wrap.appendChild(h('section', { class: 'adm-card' }, [h('p', { class: 'adm-err', text: 'This game could not be shown: ' + e.message })])); }
    });
    return wrap;
  }

  /* ---------- question database ---------- */
  function usage(game) {
    var u = {};
    Object.keys(S.days).forEach(function (d) { if (has(S.days[d], game)) itemsOf(game, S.days[d][game]).forEach(function (x) { (u[x] = u[x] || []).push(d); }); });
    Object.keys(u).forEach(function (k) { u[k].sort(); });
    return u;
  }
  function usedText(ds) { return ds && ds.length ? 'Hand-picked on ' + ds.slice(0, 4).map(pretty).join(', ') + (ds.length > 4 ? ' and ' + (ds.length - 4) + ' more' : '') : ''; }
  /* make sure the chosen day has a hand-picked entry for `game` (starting from the automatic pick), then go to its card */
  function useOnDay(game, pending, direct) {
    var d = S.date;
    if (custom(game, d) == null) { var e = S.days[d] || (S.days[d] = {}); e[game] = startFor(game, d); S.touched[d] = 1; }
    if (direct) direct(); else S.pending = pending;
    S.tab = 'cal'; S.picker = null; S.msg = ''; S.msgKind = '';
    render();
    var c = document.getElementById('card-' + game); if (c) { try { c.scrollIntoView({ block: 'start' }); } catch (x) {} var b = c.querySelector('.adm-put, button'); if (b) try { b.focus({ preventScroll: true }); } catch (x) {} }
  }
  var BROWSE = {
    grid: {
      noun: 'categories', placeholder: 'Search categories',
      filters: function () { return [{ id: 'group', label: 'Group', options: [['', 'Any group']].concat(D.grid.groups.map(function (g) { return [g, groupName(g)]; })) },
        { id: 'sort', label: 'Sort', options: [['az', 'A to Z'], ['most', 'Most members'], ['fewest', 'Fewest members']] }]; },
      rows: function (q, f) {
        var u = usage('grid'), cur = custom('grid'), keys = cur ? itemsOf('grid', cur) : [];
        var list = D.grid.cats.filter(function (c) { return (!f.group || c.group === f.group) && (!q || (c.label + ' ' + c.key + ' ' + c.group).toLowerCase().indexOf(q) >= 0); });
        list.sort(f.sort === 'most' ? function (a, b) { return b.count - a.count; } : f.sort === 'fewest' ? function (a, b) { return a.count - b.count; } : function (a, b) { return a.label < b.label ? -1 : 1; });
        return list.map(function (c) {
          return { t: c.label, m: groupName(c.group) + ' · ' + fmt(c.count) + ' members fit', u: usedText(u[c.key]),
            use: keys.indexOf(c.key) >= 0 ? null : function () { useOnDay('grid', { game: 'grid', value: c.key, label: c.label, hint: 'Press "Put it here" under the row or column it should replace.' }); } };
        });
      }
    },
    darkhorse: {
      noun: 'questions', placeholder: 'Search questions, categories or ids',
      filters: function () { return [{ id: 'd', label: 'Difficulty', options: DIFF_OPTS }, { id: 'cat', label: 'Category', options: dhCatOpts() },
        { id: 'sort', label: 'Sort', options: [['id', 'By id'], ['easy', 'Easiest first'], ['hard', 'Hardest first'], ['most', 'Most answers'], ['fewest', 'Fewest answers']] }]; },
      rows: function (q, f) {
        var u = usage('darkhorse'), cur = custom('darkhorse') || [];
        var list = D.dh.pool.filter(function (x) { return (!f.d || String(x.difficulty) === f.d) && (!f.cat || x.category === f.cat) && (!q || (x.prompt + ' ' + x.category + ' ' + x.id).toLowerCase().indexOf(q) >= 0); });
        var by = { easy: function (a, b) { return a.difficulty - b.difficulty; }, hard: function (a, b) { return b.difficulty - a.difficulty; }, most: function (a, b) { return b.n - a.n; }, fewest: function (a, b) { return a.n - b.n; } }[f.sort];
        if (by) list = list.slice().sort(by);
        return list.map(function (x) {
          return { t: x.prompt || x.id, m: dhMeta(x) + (x.broad ? ' · very broad' : '') + ' · ' + x.id, u: usedText(u[x.id]),
            use: cur.indexOf(x.id) >= 0 ? null : function () { useOnDay('darkhorse', { game: 'darkhorse', value: x.id, label: x.prompt || x.id, hint: 'Press "Replace with it" next to the question it should replace.' }); } };
        });
      }
    },
    caucus: {
      noun: 'puzzles', placeholder: 'Search group names, people or ids',
      filters: function () { return []; },
      rows: function (q) {
        var u = usage('caucus'), cur = custom('caucus');
        return D.caucus.puzzles.map(function (p, i) { return { p: p, i: i }; }).filter(function (o) {
          return !q || (o.p.id + ' ' + o.p.g.map(function (g) { return g.t + ' ' + g.p.map(function (x) { return x[0]; }).join(' '); }).join(' ')).toLowerCase().indexOf(q) >= 0;
        }).map(function (o) {
          var nx = nextCaucusAuto(o.p.id);
          return { t: 'Puzzle #' + (o.i + 1) + ' (' + o.p.id + ')', m: o.p.g.map(function (g) { return g.t; }).join(' · ') + (nx ? ' · next automatic day: ' + prettyY(nx) : ''), u: usedText(u[o.p.id]),
            more: function () { return h('details', null, [h('summary', { text: 'Show the 16 people' }), caucusGroups(o.p)]); },
            use: cur === o.p.id ? null : function () { useOnDay('caucus', null, function () { S.days[S.date].caucus = o.p.id; S.touched[S.date] = 1; }); } };
        });
      }
    },
    climb: {
      noun: 'questions', placeholder: 'Search questions or ids',
      filters: function () { return [{ id: 'stop', label: 'Place', options: placeOpts() }, { id: 'd', label: 'Difficulty', options: DIFF_OPTS }, { id: 'p', label: 'Period', options: periodOpts() }]; },
      rows: function (q, f) {
        var C = D.climb, u = usage('climb'), cur = itemsOf('climb', custom('climb'));
        return C.pool.filter(function (x) { return (!f.stop || x.stops.indexOf(f.stop) >= 0) && (!f.d || String(x.difficulty) === f.d) && (!f.p || String(x.period) === f.p) && (!q || (x.q + ' ' + x.id).toLowerCase().indexOf(q) >= 0); }).map(function (x) {
          var places = climbStops(x), sid = f.stop && places.indexOf(f.stop) >= 0 ? f.stop : places[0];
          return { t: x.q, m: DIFF[x.difficulty] + ' · ' + periodName(x.period) + ' · asked at ' + places.map(function (s) { return C.stopById[s].name; }).join(' or ') + ' · ' + x.id, u: usedText(u[x.id]),
            more: function () { return h('details', null, [h('summary', { text: 'Show the answer choices' }), h('ul', { class: 'adm-opts' }, x.options.map(function (o, k) { return h('li', { class: k === x.answer ? 'ok' : '', text: (k === x.answer ? '✓ ' : '') + o }); })), x.explain ? h('p', { class: 'adm-small', text: x.explain }) : null]); },
            use: cur.indexOf(x.id) >= 0 ? null : function () { useOnDay('climb', { game: 'climb', value: { q: x.id, s: sid }, label: x.q + ' (' + C.stopById[sid].name + ')', hint: 'Press "Replace with it" next to the stop it should replace, or "Add it at the end".' }); } };
        });
      }
    }
  };
  function database() {
    var B = S.br, spec = BROWSE[B.game], past = isPast(S.date);
    var tabs = h('div', { class: 'adm-seg adm-gametabs', role: 'group', 'aria-label': 'Game' }, GAMES.map(function (g) {
      return h('button', { type: 'button', 'aria-pressed': String(B.game === g), text: TITLE[g], onclick: function () { S.br = { game: g, q: '', f: {}, limit: PAGE }; render('.adm-gametabs [aria-pressed=true]'); } });
    }));
    var q = h('input', { type: 'search', id: 'adm-dbq', value: B.q, placeholder: spec.placeholder, 'aria-label': 'Search ' + TITLE[B.game] + ' ' + spec.noun });
    var sels = spec.filters().map(function (f) {
      var s = h('select', { 'aria-label': f.label }, f.options.map(function (o) { return h('option', { value: o[0], text: o[1], selected: (B.f[f.id] || '') === o[0] }); }));
      s.addEventListener('change', function () { B.f[f.id] = s.value; B.limit = PAGE; run(); });
      return s;
    });
    var count = h('p', { class: 'adm-small', 'aria-live': 'polite' }), res = h('ol', { class: 'adm-list adm-db' }), more = h('div', { class: 'row' });
    function run() {
      clear(res); clear(more);
      var rows = spec.rows(B.q.trim().toLowerCase(), B.f), shown = rows.slice(0, B.limit);
      count.textContent = fmt(rows.length) + ' ' + spec.noun + (B.q || Object.keys(B.f).some(function (k) { return B.f[k] && k !== 'sort'; }) ? ' match' : ' in total') + (rows.length > shown.length ? ' · showing ' + fmt(shown.length) : '');
      shown.forEach(function (r) {
        var acts = past ? [] : [h('button', { type: 'button', class: 'adm-mini', text: r.use ? 'Use on ' + pretty(S.date) : 'Already on ' + pretty(S.date), disabled: !r.use, onclick: r.use || null })];
        res.appendChild(li(r.t, r.m, acts, [r.u ? h('div', { class: 'm adm-used', text: r.u }) : null, r.more ? r.more() : null]));
      });
      if (!rows.length) res.appendChild(h('li', null, [h('p', { class: 'adm-small', text: 'Nothing matches.' })]));
      if (rows.length > shown.length) more.appendChild(h('button', { type: 'button', class: 'adm-mini', text: 'Show ' + Math.min(PAGE, rows.length - shown.length) + ' more', onclick: function () { B.limit += PAGE; run(); } }));
    }
    q.addEventListener('input', function () { B.q = q.value; B.limit = PAGE; run(); });
    run();
    return h('section', { class: 'adm-card', 'aria-label': 'Question database' }, [
      h('h2', { text: 'Question database' }), tabs,
      h('p', { class: 'adm-small adm-dbday', text: past ? 'The chosen day (' + pretty(S.date) + ') is over. Pick today or a later day on the Calendar tab to use items from here.' : 'The Use buttons put an item into ' + longDate(S.date) + '. Pick another day on the Calendar tab.' }),
      h('div', { class: 'adm-grid-sel' }, [q].concat(sels)), count, res, more
    ]);
  }

  /* ---------- screens ---------- */
  function render(focusSel) {
    var keepY = window.scrollY;
    clear(root);
    if (!token) return renderSignIn();
    var dirty = changedDates().length > 0;
    root.appendChild(h('div', { class: 'adm-top' }, [
      h('div', { class: 'adm-seg adm-maintabs', role: 'group', 'aria-label': 'View' }, [['cal', 'Calendar'], ['db', 'Question database']].map(function (t) {
        return h('button', { type: 'button', 'aria-pressed': String(S.tab === t[0]), text: t[1], onclick: function () { S.tab = t[0]; S.picker = null; render('.adm-maintabs [aria-pressed=true]'); window.scrollTo(0, 0); } });
      })),
      h('button', { type: 'button', class: 'adm-mini', text: 'Sign out', onclick: function () { if (dirty && !window.confirm('You have unsaved changes. Sign out anyway?')) return; dropToken(); S = freshState(); render(); } })
    ]));
    if (S.tab === 'db') root.appendChild(database());
    else { root.appendChild(calendar()); root.appendChild(dayPanel()); }
    var probs = problems(), chg = changedDates();
    var note = S.saving ? 'Saving…' : S.msg ? S.msg : chg.length ? 'Unsaved changes on ' + chg.slice(0, 4).map(pretty).join(', ') + (chg.length > 4 ? ' and ' + (chg.length - 4) + ' more' : '') + '.' : 'Everything is saved.';
    root.appendChild(h('div', { class: 'adm-save' + (chg.length || S.saving || S.msgKind === 'err' ? '' : ' idle') }, [
      h('p', { class: S.msgKind === 'err' || probs.length ? 'adm-err' : S.msgKind === 'ok' ? 'adm-ok' : '', text: probs.length && !S.saving ? 'Before saving: ' + probs.join('; ') + '.' : note }),
      h('div', { class: 'row adm-savebtns' }, [
        chg.length ? h('button', { type: 'button', class: 'btn ghost', text: 'Undo changes', disabled: S.saving, onclick: function () { if (!window.confirm('Throw away all unsaved changes?')) return; S.days = clone(S.saved); S.touched = {}; S.freezeOK = {}; S.picker = null; S.pending = null; S.msg = ''; render(); } }) : null,
        h('button', { type: 'button', class: 'btn red', text: 'Save schedule', disabled: S.saving || !chg.length || probs.length > 0, onclick: save })
      ])
    ]));
    if (typeof focusSel === 'string') { var f = root.querySelector(focusSel); if (f) try { f.focus({ preventScroll: true }); } catch (e) {} }
    if (Math.abs(window.scrollY - keepY) > 2) window.scrollTo(0, keepY);
  }

  function renderSignIn(err) {
    clear(root);
    var inp = h('input', { type: 'password', id: 'adm-key', autocomplete: 'off', spellcheck: 'false', placeholder: 'github_pat_…', 'aria-describedby': 'adm-key-help' });
    var keep = h('input', { type: 'checkbox', id: 'adm-keep' });
    var btn = h('button', { type: 'submit', class: 'btn red', text: 'Sign in' });
    var msg = h('p', { class: 'adm-err', role: 'alert', text: err || '' });
    var form = h('form', { onsubmit: function (ev) {
      ev.preventDefault();
      var t = inp.value.trim();
      if (/^gh[pousr]_/.test(t)) { msg.textContent = 'That is a classic GitHub key, which can reach every repository on the account. Please make a fine-grained key instead (it starts with github_pat_) using the steps above.'; return; }
      if (!FINE_KEY.test(t)) { msg.textContent = 'That does not look like a GitHub key. A fine-grained key starts with github_pat_.'; return; }
      btn.disabled = true; msg.textContent = ''; btn.textContent = 'Checking…';
      token = t;
      gh('GET', '/repos/' + REPO).then(function (r) {
        if (r.status === 401) throw new Error('GitHub did not accept that key. Check that you copied all of it and that it has not expired.');
        if (!r.ok) throw new Error('That key cannot see the site’s repository. When you create it, choose "Only select repositories" and pick daily-political-trivia.');
        if (!(r.j.permissions && r.j.permissions.push)) throw new Error('That key can read the site but not save to it. Give it Contents: Read and write.');
        storeToken(t, keep.checked);
        start();
      }).catch(function (e) { token = ''; btn.disabled = false; btn.textContent = 'Sign in'; msg.textContent = e.message || 'Could not reach GitHub. Check your connection and try again.'; });
    } }, [
      h('label', { for: 'adm-key', text: 'GitHub key' }), inp,
      h('p', { class: 'adm-small', id: 'adm-key-help', text: 'Your key stays in this browser and is only sent to GitHub.' }),
      h('div', { class: 'row' }, [keep, h('label', { for: 'adm-keep', text: 'Stay signed in on this device (only on your own private device, never a shared or work computer)' })]),
      h('div', { class: 'row' }, [btn]), msg
    ]);
    root.appendChild(h('section', { class: 'adm-card' }, [
      h('h2', { text: 'Sign in' }),
      h('p', { text: 'This page saves your choices to the site’s GitHub repository, so it needs a key from the GitHub account that owns the site. The key can only change this one repository.' }),
      h('h3', { text: 'First time: make a key' }),
      h('ol', null, [
        h('li', null, ['Signed in to GitHub as the site’s account, open ', h('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener noreferrer', text: 'New fine-grained key' }), '.']),
        h('li', { text: 'Expiration: 30 days (already filled in). When it runs out, make a new key the same way.' }),
        h('li', { text: 'Repository access: choose "Only select repositories" and pick only daily-political-trivia.' }),
        h('li', { text: 'Permissions: set Contents to "Read and write" and leave everything else as it is.' }),
        h('li', { text: 'Press Generate, then copy the key (it starts with github_pat_) and paste it below.' })
      ]),
      h('h3', { text: 'Once, on the site’s GitHub account' }),
      h('ul', null, [
        h('li', { text: 'Use the site’s own GitHub account, not a personal one: every save is a public commit under that account’s name.' }),
        h('li', { text: 'In GitHub Settings > Emails, turn on "Keep my email addresses private", so saves never show an email address.' }),
        h('li', { text: 'Tick "Stay signed in" only on your own private device. Otherwise you sign in again each time you open this page.' })
      ]),
      form
    ]));
    setTimeout(function () { try { inp.focus(); } catch (e) {} }, 0);
  }

  function save() {
    if (S.saving) return;
    var dates = changedDates();
    if (!dates.length || problems().length) return;
    S.saving = true; S.msg = ''; S.msgKind = ''; render();
    var keep = {};
    readSchedule().then(function (remote) {
      var days = remote.days;   // the file as it is on GitHub now, so changes made elsewhere to other days are kept
      dates.forEach(function (d) { if (S.days[d] && Object.keys(S.days[d]).length) days[d] = clone(S.days[d]); else delete days[d]; });
      Object.keys(days).sort().forEach(function (k) { if (k >= PRUNE_BEFORE) keep[k] = days[k]; });   // days older than KEEP_DAYS are dropped
      var text = JSON.stringify({ v: 1, days: keep }, null, 1) + '\n';
      var what = dates.slice(0, 3).join(', ') + (dates.length > 3 ? ' and ' + (dates.length - 3) + ' more' : '');
      return gh('PUT', '/repos/' + REPO + '/contents/' + FILE, { message: 'Admin: daily schedule for ' + what, content: textToB64(text), sha: remote.sha || undefined, branch: BRANCH });
    }).then(function (r) {
      if (r.status === 401) throw new Error('auth');
      if (r.status === 409 || r.status === 422) throw new Error('The schedule changed on GitHub while you were saving. Press Save again.');
      if (!r.ok) throw new Error('GitHub did not save it (' + r.status + (r.j && r.j.message ? ': ' + r.j.message : '') + ').');
      S.saved = clone(keep); S.days = clone(keep); S.sha = r.j && r.j.content ? r.j.content.sha : null;
      S.touched = {}; S.freezeOK = {}; S.pending = null; S.picker = null;
      S.saving = false; S.msgKind = 'ok';
      S.msg = 'Saved. Players will see it in about 2 to 10 minutes, once the site finishes updating.';
      render();
    }).catch(function (e) {
      S.saving = false;
      if (e.message === 'auth') { dropToken(); return renderSignIn('Your key has expired or was removed. Make a new one and sign in again. Your unsaved changes were not kept.'); }
      S.msgKind = 'err'; S.msg = e.message || 'Could not reach GitHub. Check your connection and try again.'; render();
    });
  }

  function start() {
    clear(root);
    root.appendChild(h('p', { class: 'adm-note', text: 'Loading the games and the current schedule…' }));
    Promise.all([readSchedule(), loadGrid(), loadDH(), loadCaucus(), loadClimb()]).then(function (a) {
      S.saved = clone(a[0].days); S.days = clone(a[0].days); S.sha = a[0].sha; S.touched = {}; S.freezeOK = {};
      render();
    }).catch(function (e) {
      if (e && e.message === 'auth') { dropToken(); return renderSignIn('Your key has expired or was removed. Make a new one and sign in again.'); }
      clear(root);
      root.appendChild(h('p', { class: 'adm-err', text: 'Something did not load: ' + (e && e.message ? e.message : 'unknown error') + '. Reload the page to try again.' }));
    });
  }

  window.addEventListener('beforeunload', function (e) { if (changedDates().length) { e.preventDefault(); e.returnValue = ''; } });
  token = readToken();
  if (token && !FINE_KEY.test(token)) dropToken();   // a classic key saved by an older version of this page is not used
  if (token) start(); else render();
})();
