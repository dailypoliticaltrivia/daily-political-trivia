#!/usr/bin/env node
'use strict';
/* Tests Dark Horse's answer matching and its "Did you mean?" suggestions on the real question files.
     node tools/test-dh-suggest.js
   Loads the matching code straight from games/dark-horse/trivia.js (the block between "---------- matching" and "---------- daily selection"). */
const fs = require('fs'), path = require('path'), vm = require('vm');
const DIR = path.join(__dirname, '..', 'games', 'dark-horse');
const src = fs.readFileSync(path.join(DIR, 'trivia.js'), 'utf8');
const block = src.slice(src.indexOf('/* ---------- matching'), src.indexOf('/* ---------- daily selection'));
const ctx = {}; vm.createContext(ctx); vm.runInContext(block + '\nthis.buildMatcher = buildMatcher; this.norm = norm; this.COMMON = COMMON;', ctx);
const index = JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'index.json'), 'utf8'));
const rows = index.q || index.rows || [];
const files = fs.readdirSync(path.join(DIR, 'data', 'q'));
function loadQ(id) { const f = files.find(x => x.startsWith(id + '.')); return f ? JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'q', f), 'utf8')) : null; }
/* every question in the banks, including the small ones the game no longer draws (the presidents list has under 100 answers) */
const BANK = []; JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'manifest.json'), 'utf8')).banks.forEach(f => JSON.parse(fs.readFileSync(path.join(DIR, 'data', f), 'utf8')).questions.forEach(x => BANK.push(x)));
const PRES = BANK.find(x => x.answers.some(a => a.name === 'John Quincy Adams') && x.answers.some(a => a.name === 'Jimmy Carter') && x.answers.length < 60);
function findQ(pred) { for (const f of files) { const q = JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'q', f), 'utf8')); if (pred(q)) return q; } return null; }
let fails = 0, n = 0;
function check(ok, msg) { n++; if (!ok) { fails++; console.log('FAIL  ' + msg); } else console.log('ok    ' + msg); }
const has = (q, re) => q.answers.some(a => re.test(a.name));
const nameOf = (q, xs) => xs.map(x => q.answers[x].name);

// 1. initials: AOC
let q = findQ(x => has(x, /^Alexandria Ocasio-Cortez$/) && x.answers.length >= 100);
if (q) {
  const m = ctx.buildMatcher(q), aoc = q.answers.findIndex(a => a.name === 'Alexandria Ocasio-Cortez');
  const r = m('AOC'), s = m.suggest('AOC');
  check(r.idx === aoc || s.indexOf(aoc) >= 0, '"AOC" finds Alexandria Ocasio-Cortez in ' + q.id + ' (' + (r.idx === aoc ? 'accepted' : 'suggested among ' + nameOf(q, s).join(', ')) + ')');
  check(m.suggest('Alexandria Cortez').indexOf(aoc) >= 0 || m('Alexandria Cortez').idx === aoc, '"Alexandria Cortez" suggests Alexandria Ocasio-Cortez');
  const t = m('Ocasio Cortes'); check(t.idx === aoc || m.suggest('Ocasio Cortes').indexOf(aoc) >= 0, '"Ocasio Cortes" (typo) is caught');
  check(m('Alexandria Ocasio-Cortez').idx === aoc && !m('Alexandria Ocasio-Cortez').fuzzy, 'the full name is accepted exactly');
} else console.log('skip  no question with AOC');

// 2. FDR / JFK
for (const [ini, re] of [['FDR', /^Franklin D(\.|elano)? Roosevelt$/], ['JFK', /^John F(\.|itzgerald)? Kennedy$/], ['LBJ', /^Lyndon B(\.|aines)? Johnson$/]]) {
  q = findQ(x => has(x, re) && x.answers.length >= 100);
  if (!q) { console.log('skip  no question with ' + ini); continue; }
  const m = ctx.buildMatcher(q), i = q.answers.findIndex(a => re.test(a.name));
  check(m(ini).idx === i || m.suggest(ini).indexOf(i) >= 0, '"' + ini + '" finds ' + q.answers[i].name + ' in ' + q.id);
}

// 3. nickname
q = findQ(x => has(x, /^William (J\. |Jefferson )?Clinton$|^Bill Clinton$/) && x.answers.length >= 100);
if (q) {
  const m = ctx.buildMatcher(q), i = q.answers.findIndex(a => /Clinton$/.test(a.name) && /^(William|Bill)/.test(a.name));
  check(m('Bill Clinton').idx === i || m.suggest('Bill Clinton').indexOf(i) >= 0, '"Bill Clinton" finds ' + q.answers[i].name + ' in ' + q.id);
}

// 4. shared last name offers a short list (the presidents: John Adams and John Quincy Adams, both well known)
q = PRES;
if (q) {
  const m = ctx.buildMatcher(q), s = m.suggest('Adams');
  check(s.length >= 2 && s.length <= 4 && s.every(x => / Adams$/.test(q.answers[x].name)), '"Adams" offers ' + s.length + ' Adamses in ' + q.id + ': ' + nameOf(q, s).join(', '));
}

// 4b. a bare common name never jumps to one person: no lock-in, no "Did you mean?", unless the person is a well-known answer (weight 1-2)
const GENERIC = ['smith', 'james', 'johnson', 'john', 'william', 'williams', 'jones', 'brown', 'miller', 'davis', 'lee', 'thomas', 'Smith', 'JAMES', 'Senator Smith'];
{
  let bad = [], seen = 0;
  for (const f of files) {
    const qq = JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'q', f), 'utf8')), m = ctx.buildMatcher(qq);
    for (const w of GENERIC) {
      const r = m(w), s = m.suggest(w), k = ctx.norm(w).replace(/^senator /, '');
      const exactAlias = qq.answers.some(a => ctx.norm(a.name) === k || (a.aliases || []).some(x => ctx.norm(x) === k));
      if (exactAlias) continue;   /* a curated alias (or a one-word name) is a deliberate spelling */
      seen++;
      const pick = r.idx !== undefined ? [r.idx] : [];
      if (r.fuzzy) bad.push(qq.id + ' "' + w + '" typo-matched ' + qq.answers[r.idx].name);
      for (const x of pick.concat(s)) if ((qq.answers[x].weight || 3) > 2 && !/\d| of | on |\b(Fort|Camp|Battle|Operation|Field) | Base$/.test(qq.answers[x].name)) {   /* a place or event named after someone is fine */
        bad.push(qq.id + ' "' + w + '" -> ' + qq.answers[x].name + ' (weight ' + qq.answers[x].weight + ')'); break; }
      if (s.length === 1 && r.idx === undefined) bad.push(qq.id + ' "' + w + '" suggests only ' + qq.answers[s[0]].name);
    }
  }
  check(bad.length === 0, 'bare common names (' + GENERIC.length + ' spellings x ' + files.length + ' questions, ' + seen + ' lookups) never reach an obscure answer or a typo' + (bad.length ? ': ' + bad.slice(0, 8).join('; ') : ''));
}
for (const [w, re, want] of [['Carter', /^Jimmy Carter$/, true], ['Jackson', /^Andrew Jackson$/, true], ['Smith', null, false], ['James', null, false]]) {
  q = PRES; if (!q) { console.log('skip  no presidents question'); break; }
  const m = ctx.buildMatcher(q), r = m(w);
  if (want) { const i = q.answers.findIndex(a => re.test(a.name)); check(r.idx === i && !r.fuzzy, '"' + w + '" still locks in ' + q.answers[i].name + ' among the presidents (a well-known answer)'); }
  else check(r.idx === undefined && m.suggest(w).length === 0, '"' + w + '" alone locks in nothing among the presidents');
}
q = findQ(x => x.answers.filter(a => /v. Adams$|^Adams v./.test(a.name)).length >= 2);
if (q) { const m = ctx.buildMatcher(q); check(m('Adams').idx === undefined && m.suggest('Adams').length === 0, '"Adams" offers no random "... v. Adams" case in ' + q.id); }

// 4b2. a curated single-word alias ("Washington", "Obama", "Romney") is a deliberate answer: it still locks in exactly, common name or not
{
  let bad = [], cnt = 0, commonCnt = 0;
  for (const qq of BANK) {
    const m = ctx.buildMatcher(qq), own = new Map();
    qq.answers.forEach((a, i) => [a.name].concat(a.aliases || []).forEach(x => { const k = ctx.norm(x); if (!own.has(k)) own.set(k, new Set()); own.get(k).add(i); }));
    qq.answers.forEach((a, i) => (a.aliases || []).forEach(x => {
      const k = ctx.norm(x); if (!k || k.indexOf(' ') >= 0) return;
      cnt++; if (ctx.COMMON[k]) commonCnt++;
      const r = m(x), owners = own.get(k);
      if (owners.size === 1 ? !(r.idx === i && !r.fuzzy) : !r.ambiguous) bad.push(qq.id + ' "' + x + '" -> ' + JSON.stringify(r));
    }));
  }
  check(bad.length === 0, cnt + ' single-word aliases in the banks (' + commonCnt + ' of them common names) all still lock in exactly' + (bad.length ? ': ' + bad.slice(0, 8).join('; ') : ''));
}
for (const [w, want] of [['Obama', /^Barack Obama$/], ['Washington', /^George Washington$/], ['Romney', /^Mitt Romney$/]]) {
  const qq = BANK.find(x => x.answers.some(a => want.test(a.name) && (a.aliases || []).includes(w)));
  if (!qq) { console.log('skip  no question with the alias ' + w); continue; }
  const m = ctx.buildMatcher(qq), i = qq.answers.findIndex(a => want.test(a.name));
  check(m(w).idx === i && !m(w).fuzzy, '"' + w + '" (a curated alias) is accepted exactly as ' + qq.answers[i].name + ' in ' + qq.id);
}
for (const w of ['smith', 'james']) {
  let offered = [];
  for (const qq of BANK) { const s = ctx.buildMatcher(qq).suggest(w); if (s.length === 1) offered.push(qq.id + ': ' + qq.answers[s[0]].name); }
  check(offered.length === 0, '"' + w + '" never gets a one-person "Did you mean?" in any of ' + BANK.length + ' questions' + (offered.length ? ': ' + offered.slice(0, 5).join('; ') : ''));
}

// 4c. close spellings of a specific answer are still caught
q = findQ(x => has(x, /^Henry Kissinger$/) && x.answers.length >= 30);
if (q) {
  const m = ctx.buildMatcher(q), i = q.answers.findIndex(a => a.name === 'Henry Kissinger');
  for (const typo of ['Kisinger', 'Kissenger', 'Henry Kissinjer', 'Henery Kissinger']) check(m(typo).idx === i || m.suggest(typo).indexOf(i) >= 0, '"' + typo + '" finds Henry Kissinger in ' + q.id);
}
q = findQ(x => has(x, /^Robert Smith$/) && x.answers.length >= 30);
if (q) {
  const m = ctx.buildMatcher(q), i = q.answers.findIndex(a => a.name === 'Robert Smith');
  check(m('Robert Smith').idx === i, '"Robert Smith" (the full name) is accepted in ' + q.id);
  check(m('Robert Smth').idx === i || m.suggest('Robert Smth').indexOf(i) >= 0, '"Robert Smth" (typo in a full name) finds Robert Smith');
  check(m('Smith').idx === undefined && m.suggest('Smith').indexOf(i) < 0 && m('Smyth').idx === undefined, '"Smith" / "Smyth" alone do not lock in Robert Smith');
  check(m('Smith').generic === true, '"Smith" alone gets the "type more of the name" message');
}

// 5. junk and short words never suggest
q = loadQ(rows[0].id);
{
  const m = ctx.buildMatcher(q);
  for (const junk of ['zzzz', 'qwxv', 'the', 'a', 'asdfghjkl', '12345']) check(m.suggest(junk).length === 0 || junk.length >= 4 && m.suggest(junk).length <= 4, '"' + junk + '" gives ' + m.suggest(junk).length + ' suggestion(s) in ' + q.id);
}

// 6. speed: suggest on every playable question stays fast
let worst = 0, total = 0, cnt = 0;
for (const r of rows.slice(0, 120)) {
  const qq = loadQ(r.id); if (!qq) continue;
  const m = ctx.buildMatcher(qq);
  const t0 = process.hrtime.bigint(); m.suggest('Jonh Smiht'); m.suggest('abc'); m.suggest('Bill Johnsen');
  const ms = Number(process.hrtime.bigint() - t0) / 1e6; worst = Math.max(worst, ms); total += ms; cnt++;
}
check(worst < 150, 'suggestions are fast: worst ' + worst.toFixed(1) + ' ms for 3 lookups, mean ' + (total / cnt).toFixed(1) + ' ms (' + cnt + ' questions)');

console.log('\n' + (fails ? 'RESULT: ' + fails + ' FAIL of ' + n : 'RESULT: OK (' + n + ' checks)'));
process.exit(fails ? 1 : 0);
