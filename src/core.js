'use strict';
/*
 * Prismatica Recall — core logic (no Obsidian dependency, unit-tested in Node).
 *   parseCards(text, opts)   → flashcards found in a note
 *   answer(state, rating, …) → next scheduling state (Anki-style SM-2)
 */

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const PARSE_DEFAULTS = {
  inlineSep: '::',
  reversedSep: ':::',
  multiSep: '?',
  multiReversedSep: '??',
  callouts: true,
  calloutTypes: ['flashcard', 'recall', 'quiz', 'card'],
  cloze: true,
};

const SCHED_DEFAULTS = {
  learningSteps: [1, 10],   // minutes
  relearningSteps: [10],    // minutes
  graduatingInterval: 1,    // days
  easyInterval: 4,          // days
  startingEase: 2.5,
  minEase: 1.3,
  easyBonus: 1.3,
  hardInterval: 1.2,
  lapseMultiplier: 0.5,
  maxInterval: 36500,
};

/* ---------------------------------------------------------------- hashing */
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/* ---------------------------------------------------------------- parsing */
const CLOZE_RE = /\{\{(?:c(\d+)::)?(.+?)(?:::([^}]*))?\}\}/g;
const TAG_LINE_RE = /^(\s*#[^\s#]+)+\s*$/;
const LIST_PREFIX_RE = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?/;

/** Index of `sep` in `line`, ignoring anything inside `inline code`. */
function findSep(line, sep) {
  const masked = line.replace(/`[^`]*`/g, m => ' '.repeat(m.length));
  return masked.indexOf(sep);
}

function hasCloze(line) {
  CLOZE_RE.lastIndex = 0;
  const ok = CLOZE_RE.test(line);
  CLOZE_RE.lastIndex = 0;
  return ok;
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function clozeCards(line, lineNo, heading) {
  const keys = [];
  let auto = 0;
  line.replace(CLOZE_RE, (m, n) => { keys.push(n ? 'c' + n : 'a' + (++auto)); return m; });
  const groups = [...new Set(keys)];
  return groups.map(g => {
    let i = 0;
    const build = (reveal) => line.replace(CLOZE_RE, (m, n, ans, hint) => {
      const k = keys[i++];
      if (k !== g) return ans;
      return reveal
        ? `<span class="pr-cloze-answer">${ans}</span>`
        : `<span class="pr-cloze-blank">[${hint ? escapeHtml(hint.trim()) : '…'}]</span>`;
    });
    const front = build(false);
    i = 0;
    const back = build(true);
    return { type: 'cloze', front, back, line: lineNo, heading, keySource: line + '#' + g };
  });
}

function cleanFront(lines) {
  return lines.filter(l => !TAG_LINE_RE.test(l)).join('\n').trim();
}

function parseBlock(block, heading, out, o) {
  if (!block.length) return;
  const first = block[0].text.trim();

  // ----- callout block:  > [!flashcard] Question
  const cm = first.match(/^>\s*\[!([^\]|]+)(?:\|[^\]]*)?\][+-]?\s*(.*)$/);
  if (cm || first.startsWith('>')) {
    let j = 0;
    const body = [];
    if (cm) j = 1;
    while (j < block.length && block[j].text.trim().startsWith('>')) {
      body.push({ text: block[j].text.trim().replace(/^>\s?/, ''), line: block[j].line });
      j++;
    }
    const type = cm ? cm[1].trim().toLowerCase() : '';
    if (cm && o.callouts && o.calloutTypes.includes(type)) {
      let front = cm[2].trim();
      let backLines = body.map(b => b.text);
      if (!front) {
        const k = backLines.findIndex(l => l.trim());
        if (k >= 0) { front = backLines[k].trim(); backLines = backLines.slice(k + 1); }
      }
      const back = backLines.join('\n').trim();
      if (front && back) {
        out.push({ type: 'callout', front, back, line: block[0].line, heading, keySource: front });
      }
    } else {
      // ordinary quote / callout: cards may live inside it
      splitAndParse(body, heading, out, o);
    }
    if (j < block.length) parseBlock(block.slice(j), heading, out, o);
    return;
  }

  // ----- multi-line card:  question lines / ? / answer lines
  const k = block.findIndex(b => {
    const t = b.text.trim();
    return t === o.multiSep || t === o.multiReversedSep;
  });
  if (k > 0 && k < block.length - 1) {
    const rev = block[k].text.trim() === o.multiReversedSep;
    const front = cleanFront(block.slice(0, k).map(b => b.text));
    const back = block.slice(k + 1).map(b => b.text).join('\n').trim();
    if (front && back) {
      out.push({ type: 'multi', front, back, line: block[0].line, heading, keySource: front });
      if (rev) out.push({ type: 'multi-rev', front: back, back: front, line: block[0].line, heading, keySource: back });
    }
    return;
  }

  // ----- line by line: cloze, reversed, basic
  for (const b of block) {
    const line = b.text.replace(LIST_PREFIX_RE, '').trim();
    if (!line) continue;
    if (o.cloze && hasCloze(line)) {
      out.push(...clozeCards(line, b.line, heading));
      continue;
    }
    const ri = findSep(line, o.reversedSep);
    if (ri > 0) {
      const front = line.slice(0, ri).trim();
      const back = line.slice(ri + o.reversedSep.length).trim();
      if (front && back) {
        out.push({ type: 'basic', front, back, line: b.line, heading, keySource: front });
        out.push({ type: 'reversed', front: back, back: front, line: b.line, heading, keySource: back });
      }
      continue;
    }
    const si = findSep(line, o.inlineSep);
    if (si > 0) {
      const front = line.slice(0, si).trim();
      const back = line.slice(si + o.inlineSep.length).trim();
      if (front && back) out.push({ type: 'basic', front, back, line: b.line, heading, keySource: front });
    }
  }
}

/** Split lines (already stripped of quote markers) on blank lines and parse each block. */
function splitAndParse(lines, heading, out, o) {
  let block = [];
  for (const l of lines) {
    if (!l.text.trim()) { parseBlock(block, heading, out, o); block = []; }
    else block.push(l);
  }
  parseBlock(block, heading, out, o);
}

function parseCards(text, opts) {
  const o = Object.assign({}, PARSE_DEFAULTS, opts || {});
  const lines = String(text).split(/\r?\n/);
  const out = [];
  let i = 0;

  // skip YAML frontmatter
  if (lines.length && lines[0].trim() === '---') {
    for (let j = 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t === '---' || t === '...') { i = j + 1; break; }
    }
  }

  let heading = '';
  let block = [];
  let fence = null;
  let inComment = false;
  const flush = () => { parseBlock(block, heading, out, o); block = []; };

  for (; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (fence) { if (t.startsWith(fence)) fence = null; continue; }
    if (inComment) { if (t.includes('%%')) inComment = false; continue; }
    const f = t.match(/^(`{3,}|~{3,})/);
    if (f) { flush(); fence = f[1]; continue; }
    if (t.startsWith('%%')) { flush(); if (!(t.length > 2 && t.endsWith('%%'))) inComment = true; continue; }
    if (t === '') { flush(); continue; }
    const h = t.match(/^#{1,6}\s+(.*)$/);
    if (h) { flush(); heading = h[1].replace(/#+\s*$/, '').trim(); continue; }
    if (/^>\s*\[!/.test(t) && block.length) flush();
    block.push({ text: raw, line: i });
  }
  flush();
  return out;
}

/* ------------------------------------------------------------- scheduling */
function newState() {
  return { state: 'new', due: 0, ivl: 0, ease: 0, step: 0, reps: 0, lapses: 0 };
}

function fuzz(days, rand) {
  if (days < 3) return days;
  const f = days < 7 ? 0.15 : days < 30 ? 0.1 : 0.05;
  return days * (1 + (rand() * 2 - 1) * f);
}

/**
 * Apply a rating (1 Again · 2 Hard · 3 Good · 4 Easy) and return the new state.
 * Pure: never mutates `prev`.
 */
function answer(prev, rating, now, settings, rand) {
  const s = Object.assign({}, SCHED_DEFAULTS, settings || {});
  rand = rand || Math.random;
  const c = Object.assign(newState(), prev || {});
  c.reps += 1;
  c.last = now;

  if (c.state === 'new') {
    c.state = 'learning';
    c.step = 0;
    c.ease = s.startingEase;
  }

  if (c.state === 'learning' || c.state === 'relearning') {
    const relearn = c.state === 'relearning';
    const steps = (relearn ? s.relearningSteps : s.learningSteps).filter(x => x > 0);
    const graduate = (days) => {
      c.state = 'review';
      c.step = 0;
      c.ivl = Math.max(1, Math.round(days));
      c.due = now + c.ivl * DAY;
    };
    if (!steps.length) {
      if (rating === 1) { c.due = now + MIN; return c; }
      graduate(rating === 4 ? (relearn ? c.ivl + 1 : s.easyInterval) : (relearn ? c.ivl : s.graduatingInterval));
      return c;
    }
    if (rating === 1) {
      c.step = 0;
      c.due = now + steps[0] * MIN;
    } else if (rating === 2) {
      const cur = steps[Math.min(c.step, steps.length - 1)];
      const next = steps[c.step + 1];
      const delay = c.step === 0 && next ? (cur + next) / 2 : cur;
      c.due = now + delay * MIN;
    } else if (rating === 3) {
      c.step += 1;
      if (c.step >= steps.length) graduate(relearn ? Math.max(1, c.ivl) : s.graduatingInterval);
      else c.due = now + steps[c.step] * MIN;
    } else {
      graduate(relearn ? Math.max(1, c.ivl) + 1 : s.easyInterval);
    }
    return c;
  }

  // ----- review card
  const ivl = Math.max(1, c.ivl);
  if (rating === 1) {
    c.lapses += 1;
    c.ease = Math.max(s.minEase, c.ease - 0.2);
    c.ivl = Math.max(1, Math.round(ivl * s.lapseMultiplier));
    const steps = s.relearningSteps.filter(x => x > 0);
    if (steps.length) {
      c.state = 'relearning';
      c.step = 0;
      c.due = now + steps[0] * MIN;
    } else {
      c.due = now + c.ivl * DAY;
    }
    return c;
  }
  const hard = Math.max(ivl + 1, ivl * s.hardInterval);
  const good = Math.max(hard + 1, ivl * c.ease);
  const easy = Math.max(good + 1, ivl * c.ease * s.easyBonus);
  let days = rating === 2 ? hard : rating === 3 ? good : easy;
  if (rating === 2) c.ease = Math.max(s.minEase, c.ease - 0.15);
  if (rating === 4) c.ease += 0.15;
  days = Math.min(s.maxInterval, Math.max(1, Math.round(fuzz(days, rand))));
  c.ivl = days;
  c.due = now + days * DAY;
  return c;
}

function formatInterval(ms) {
  const min = ms / MIN;
  if (min < 1) return '<1m';
  if (min < 60) return Math.round(min) + 'm';
  const h = min / 60;
  if (h < 24) return Math.round(h) + 'h';
  const d = h / 24;
  if (d < 30) return Math.round(d) + 'd';
  const trim = (x) => x.toFixed(1).replace(/\.0$/, '');
  if (d < 365) return trim(d / 30) + 'mo';
  return trim(d / 365) + 'y';
}

/** Labels for the four answer buttons (no fuzz). */
function previewIntervals(prev, now, settings) {
  return [1, 2, 3, 4].map(r => formatInterval(answer(prev, r, now, settings, () => 0.5).due - now));
}

/* ------------------------------------------------------------------ dates */
function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function endOfDay(t) { return startOfDay(t) + DAY - 1; }
function dayKey(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

module.exports = {
  MIN, DAY, PARSE_DEFAULTS, SCHED_DEFAULTS,
  hash, parseCards, newState, answer, formatInterval, previewIntervals,
  startOfDay, endOfDay, dayKey, CLOZE_RE,
};
