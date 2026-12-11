/*! Prismatica Recall v1.0.3 — spaced repetition for Obsidian. MIT License. */
'use strict';
const Core = (function () {
  const module = { exports: {} };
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

  return module.exports;
})();

/*
 * Prismatica Recall — Obsidian plugin layer.
 * `Core` (src/core.js) is inlined above this file by build.js.
 */
const {
  Plugin, Modal, Notice, PluginSettingTab, Setting, MarkdownRenderer,
  TFile, TFolder, Component, setIcon, getAllTags, debounce, FuzzySuggestModal, Platform,
} = require('obsidian');

const LEARN_AHEAD = 20 * Core.MIN;

const DEFAULT_SETTINGS = {
  tag: 'flashcards',
  folders: '',
  calloutCards: true,
  clozeCards: true,
  readingView: true,
  newPerDay: 20,
  reviewsPerDay: 200,
  newOrder: 'note',          // 'note' | 'random'
  showStatusBar: true,
  learningSteps: '1 10',
  relearningSteps: '10',
  graduatingInterval: 1,
  easyInterval: 4,
  startingEase: 250,
  lastFolder: '',            // folder filter remembered by the deck view ('' = whole vault)
};

const RATINGS = [
  { r: 1, key: '1', label: 'Again', cls: 'pr-rate-again' },
  { r: 2, key: '2', label: 'Hard', cls: 'pr-rate-hard' },
  { r: 3, key: '3', label: 'Good', cls: 'pr-rate-good' },
  { r: 4, key: '4', label: 'Easy', cls: 'pr-rate-easy' },
];

function fmtDay(t, long) {
  return new Date(t).toLocaleDateString(undefined, long ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric' });
}

function parseSteps(str) {
  return String(str).split(/[\s,]+/).map(Number).filter(n => isFinite(n) && n > 0);
}

/** A card side as one line of plain text (no HTML, wikilink brackets or markdown marks). */
function plainText(md) {
  return String(md)
    .replace(/<[^>]+>/g, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')               // list items → "a · b · c"
    .replace(/\n\s*(?:[-*+]|\d+[.)])\s+/g, ' · ')
    .replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/[*_`=#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ---------- card browser */
const BROWSE_PAGE = 200;
const STATE_LABELS = { new: 'New', learning: 'Learning', relearning: 'Relearning', young: 'Young', mature: 'Mature' };
const STATE_ORDER = { new: 0, learning: 1, relearning: 2, young: 3, mature: 4 };
const STATE_FILTERS = [
  ['', 'All states'], ['due', 'Due today'], ['new', 'New'], ['learning', 'Learning'],
  ['young', 'Young'], ['mature', 'Mature'], ['lapsed', 'Forgotten at least once'],
];

/** new · learning · relearning · young (interval < 21 days) · mature */
function cardKind(st) {
  if (!st || st.state === 'new') return 'new';
  if (st.state !== 'review') return st.state === 'relearning' ? 'relearning' : 'learning';
  return st.ivl >= 21 ? 'mature' : 'young';
}

/** Table columns: `text` columns sort alphabetically, `num` columns numerically. */
const BROWSE_COLS = [
  { key: 'q', label: 'Question', text: r => r.q },
  { key: 'a', label: 'Answer', text: r => r.a },
  { key: 'deck', label: 'Deck', text: r => r.card.deck },
  { key: 'note', label: 'Note', text: r => r.card.path, num: r => r.card.line },
  { key: 'state', label: 'State', num: r => STATE_ORDER[r.kind] },
  { key: 'due', label: 'Due', num: r => r.due, end: true },
  { key: 'ivl', label: 'Interval', num: r => (r.st ? r.st.ivl || 0 : 0), end: true },
  { key: 'ease', label: 'Ease', num: r => (r.st ? r.st.ease || 0 : 0), end: true },
  { key: 'reps', label: 'Reviews', num: r => (r.st ? r.st.reps || 0 : 0), end: true },
  { key: 'lapses', label: 'Lapses', num: r => (r.st ? r.st.lapses || 0 : 0), end: true },
];

function compareBy(col, x, y) {
  if (col.text) {
    const d = col.text(x).localeCompare(col.text(y));
    if (d || !col.num) return d;
  }
  const a = col.num(x), b = col.num(y);
  return a === b ? 0 : a < b ? -1 : 1;   // not a - b: new cards are due at Infinity
}

/* ======================================================================= */
class PrismaticaRecall extends Plugin {
  async onload() {
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
    this.states = data.cards || {};
    this.days = data.days || {};
    this.log = Array.isArray(data.log) ? data.log : [];   // review history: { t, id, r, k, ivl, s }
    this.cards = new Map();            // path → card[]
    this.pending = new Set();
    this.ready = false;

    this.requestSave = debounce(() => this.persist(), 800, true);
    this.flushScans = debounce(() => this.processPending(), 400, true);

    this.addRibbonIcon('layers', 'Prismatica Recall: review flashcards', () => this.openDecks());

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass('pr-status', 'mod-clickable');
    this.statusEl.setAttr('aria-label', 'Review flashcards');
    this.registerDomEvent(this.statusEl, 'click', () => this.openDecks());

    this.addCommand({ id: 'open-decks', name: 'Open decks', callback: () => this.openDecks() });
    this.addCommand({ id: 'open-stats', name: 'Open statistics', callback: () => { const m = this.openDecks(); m.renderStats(); } });
    this.addCommand({ id: 'browse-cards', name: 'Browse all cards', callback: () => { const m = this.openDecks(); m.renderBrowse(); } });
    this.addCommand({ id: 'review-all', name: 'Review all due cards', callback: () => this.startReview({}) });
    this.addCommand({
      id: 'review-note', name: 'Review cards in the current note',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || !this.cards.get(file.path)?.length) return false;
        if (!checking) this.startReview({ path: file.path, cram: true });
        return true;
      },
    });
    this.addCommand({
      id: 'review-current-folder', name: "Review cards in the current note's folder",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const folder = file && file.parent ? file.parent.path : null;
        if (folder == null || !this.filterCards({ folder }).length) return false;
        if (!checking) this.startReview({ folder });
        return true;
      },
    });
    this.addCommand({
      id: 'review-folder', name: 'Review cards in a folder…',
      callback: () => new FolderSuggest(this.app, this, (folder) => this.startReview({ folder })).open(),
    });
    // right-click a folder or note in the file explorer
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (file instanceof TFolder) {
        const n = this.filterCards({ folder: file.path }).length;
        if (!n) return;
        menu.addItem(item => item.setTitle(`Review flashcards in folder (${n})`).setIcon('layers')
          .onClick(() => this.startReview({ folder: file.path })));
        menu.addItem(item => item.setTitle('Open flashcard decks for this folder').setIcon('library')
          .onClick(() => { this.settings.lastFolder = file.path; this.requestSave(); this.openDecks(); }));
      } else if (file instanceof TFile && this.cards.get(file.path)?.length) {
        menu.addItem(item => item.setTitle(`Review flashcards in note (${this.cards.get(file.path).length})`).setIcon('layers')
          .onClick(() => this.startReview({ path: file.path, cram: true })));
      }
    }));
    this.addCommand({ id: 'rescan', name: 'Rescan vault for flashcards', callback: async () => { await this.scanAll(); new Notice(`Prismatica Recall: ${this.allCards().length} cards found`); } });

    this.addSettingTab(new RecallSettingTab(this.app, this));
    this.registerMarkdownPostProcessor((el, ctx) => this.decorate(el, ctx));

    this.app.workspace.onLayoutReady(async () => {
      await this.scanAll();
      this.ready = true;
      this.registerEvent(this.app.metadataCache.on('changed', (file) => { this.pending.add(file); this.flushScans(); }));
      this.registerEvent(this.app.vault.on('delete', (file) => {
        if (file instanceof TFile && this.cards.delete(file.path)) this.refreshStatus();
      }));
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.onRename(file, oldPath)));
    });
    this.registerInterval(window.setInterval(() => this.refreshStatus(), 60 * 1000));
  }

  onunload() { this.persist(); }

  persist() {
    if (this.log.length > 100000) this.log.splice(0, this.log.length - 100000);
    return this.saveData({ settings: this.settings, cards: this.states, days: this.days, log: this.log });
  }

  get sched() {
    const s = this.settings;
    return {
      learningSteps: parseSteps(s.learningSteps),
      relearningSteps: parseSteps(s.relearningSteps),
      graduatingInterval: Number(s.graduatingInterval) || 1,
      easyInterval: Number(s.easyInterval) || 4,
      startingEase: (Number(s.startingEase) || 250) / 100,
    };
  }

  /* ----------------------------------------------------------- scanning */
  deckFor(file) {
    if (!(file instanceof TFile) || file.extension !== 'md') return null;
    const want = this.settings.tag.replace(/^#/, '').trim().toLowerCase();
    const cache = this.app.metadataCache.getFileCache(file);
    const tags = (cache && getAllTags(cache)) || [];
    if (want) {
      for (const raw of tags) {
        const tag = raw.replace(/^#/, '');
        const low = tag.toLowerCase();
        if (low === want) return (file.parent && file.parent.path !== '/') ? file.parent.name : 'Default';
        if (low.startsWith(want + '/')) return tag.slice(want.length + 1);
      }
    }
    const folders = this.settings.folders.split(',').map(f => f.trim().replace(/^\/|\/$/g, '')).filter(Boolean);
    for (const f of folders) {
      if (file.path === f || file.path.startsWith(f + '/')) return f.split('/').pop();
    }
    return null;
  }

  async scanFile(file) {
    const deck = this.deckFor(file);
    if (!deck) { this.cards.delete(file.path); return; }
    const text = await this.app.vault.cachedRead(file);
    const parsed = Core.parseCards(text, { callouts: this.settings.calloutCards, cloze: this.settings.clozeCards });
    const seen = new Map();
    const list = parsed.map((c) => {
      let id = file.path + '#' + Core.hash(c.type + '|' + c.keySource.trim());
      const n = seen.get(id) || 0;
      seen.set(id, n + 1);
      if (n) id += '~' + n;
      return Object.assign(c, { id, path: file.path, deck, note: file.basename });
    });
    if (list.length) this.cards.set(file.path, list);
    else this.cards.delete(file.path);
  }

  async scanAll() {
    this.cards.clear();
    for (const file of this.app.vault.getMarkdownFiles()) {
      try { await this.scanFile(file); } catch (e) { console.error('Prismatica Recall: failed to scan', file.path, e); }
    }
    this.refreshStatus();
  }

  async processPending() {
    const files = [...this.pending];
    this.pending.clear();
    for (const f of files) await this.scanFile(f);
    this.refreshStatus();
  }

  onRename(file, oldPath) {
    if (!(file instanceof TFile)) return;
    const prefix = oldPath + '#';
    let moved = false;
    for (const id of Object.keys(this.states)) {
      if (id.startsWith(prefix)) {
        this.states[file.path + '#' + id.slice(prefix.length)] = this.states[id];
        delete this.states[id];
        moved = true;
      }
    }
    this.cards.delete(oldPath);
    if (moved) this.requestSave();
    this.pending.add(file);
    this.flushScans();
  }

  allCards() { return [].concat(...this.cards.values()); }

  /** Cards matching { deck, path, folder } (folder includes subfolders; '' or '/' = whole vault). */
  filterCards(opts) {
    let cards = this.allCards();
    if (!opts) return cards;
    const folder = (opts.folder || '').replace(/^\/+|\/+$/g, '');
    if (folder) cards = cards.filter(c => c.path.startsWith(folder + '/'));
    if (opts.deck) cards = cards.filter(c => c.deck === opts.deck || c.deck.startsWith(opts.deck + '/'));
    if (opts.path) cards = cards.filter(c => c.path === opts.path);
    return cards;
  }

  /** Every folder (and parent folder) that holds cards → card count. */
  cardFolders() {
    const out = new Map();
    for (const c of this.allCards()) {
      const parts = c.path.split('/').slice(0, -1);
      for (let i = 1; i <= parts.length; i++) {
        const f = parts.slice(0, i).join('/');
        out.set(f, (out.get(f) || 0) + 1);
      }
    }
    return new Map([...out.entries()].sort((a, b) => a[0].localeCompare(b[0])));
  }

  /* -------------------------------------------------------- statistics */
  today() {
    const k = Core.dayKey(Date.now());
    if (!this.days[k]) this.days[k] = { new: 0, reviews: 0, time: 0 };
    return this.days[k];
  }

  classify(card, now, eod) {
    const st = this.states[card.id];
    if (!st || st.state === 'new') return 'new';
    if (st.due > eod) return 'later';
    return st.state === 'review' ? 'review' : 'learning';
  }

  countsFor(cards) {
    const now = Date.now(), eod = Core.endOfDay(now);
    const c = { new: 0, learning: 0, review: 0, total: cards.length };
    for (const card of cards) {
      const k = this.classify(card, now, eod);
      if (k !== 'later') c[k]++;
    }
    return c;
  }

  newLeftToday() { return Math.max(0, this.settings.newPerDay - this.today().new); }
  reviewsLeftToday() { return Math.max(0, this.settings.reviewsPerDay - this.today().reviews); }

  dueToday(cards) {
    const c = this.countsFor(cards || this.allCards());
    return {
      learning: c.learning,
      review: Math.min(c.review, this.reviewsLeftToday()),
      new: Math.min(c.new, this.newLeftToday()),
    };
  }

  streak() {
    let n = 0;
    let t = Date.now();
    if (!this.days[Core.dayKey(t)]?.reviews && !this.days[Core.dayKey(t)]?.new) t -= Core.DAY;
    for (;;) {
      const d = this.days[Core.dayKey(t)];
      if (!d || !(d.reviews + d.new)) break;
      n++;
      t -= Core.DAY;
    }
    return n;
  }

  forecast(daysAhead, cards) {
    const start = Core.startOfDay(Date.now());
    const out = new Array(daysAhead).fill(0);
    for (const card of cards || this.allCards()) {
      const st = this.states[card.id];
      if (!st || st.state === 'new') continue;
      const i = Math.max(0, Math.floor((st.due - start) / Core.DAY));
      if (i < daysAhead) out[i]++;
    }
    return out;
  }

  /**
   * Review history for the stats page.
   * opts: { folder, days } — days = length of the range ending today.
   */
  stats(opts) {
    const folder = (opts.folder || '').replace(/^\/+|\/+$/g, '');
    const inFolder = (id) => !folder || id.startsWith(folder + '/');
    const DAY = Core.DAY;
    const todayStart = Core.startOfDay(Date.now());
    const rangeStart = todayStart - (opts.days - 1) * DAY;
    const phase = (k) => (k === 'review' ? 'review' : k === 'new' ? 'new' : 'learning');

    // per-day activity from the log (folder-aware)
    const byDay = new Map();   // dayKey → { new, learning, review, time }
    for (const e of this.log) {
      if (!inFolder(e.id)) continue;
      const key = Core.dayKey(e.t);
      if (!byDay.has(key)) byDay.set(key, { new: 0, learning: 0, review: 0, time: 0 });
      const d = byDay.get(key);
      d[phase(e.k)]++;
      d.time += e.s || 0;
    }
    // older days recorded before the log existed (whole-vault view only)
    if (!folder) {
      for (const [key, d] of Object.entries(this.days)) {
        if (byDay.has(key) || !(d.new + d.reviews)) continue;
        byDay.set(key, { new: d.new, learning: 0, review: d.reviews, time: d.time || 0, legacy: true });
      }
    }
    const total = (d) => (d ? d.new + d.learning + d.review : 0);

    const series = [];
    for (let i = 0; i < opts.days; i++) {
      const t = rangeStart + i * DAY + DAY / 2;   // midday avoids DST edges
      const key = Core.dayKey(t);
      series.push(Object.assign({ key, t }, byDay.get(key) || { new: 0, learning: 0, review: 0, time: 0 }));
    }

    // answer buttons + retention within the range
    const buttons = { learning: [0, 0, 0, 0], review: [0, 0, 0, 0] };
    for (const e of this.log) {
      if (e.t < rangeStart || !inFolder(e.id)) continue;
      buttons[e.k === 'review' ? 'review' : 'learning'][e.r - 1]++;
    }
    const revTotal = buttons.review.reduce((a, b) => a + b, 0);
    const retention = revTotal ? (revTotal - buttons.review[0]) / revTotal : null;

    // streaks
    const active = (t) => total(byDay.get(Core.dayKey(t))) > 0;
    let current = 0;
    let t = todayStart + DAY / 2;
    if (!active(t)) t -= DAY;
    while (active(t)) { current++; t -= DAY; }
    let best = 0, run = 0, prev = null;
    for (const key of [...byDay.keys()].filter(k => total(byDay.get(k)) > 0).sort()) {
      const tt = new Date(key + 'T12:00:00').getTime();
      run = prev != null && Math.round((tt - prev) / DAY) === 1 ? run + 1 : 1;
      best = Math.max(best, run);
      prev = tt;
    }

    // heatmap: last 20 weeks, aligned so the last column ends this week
    const weeks = opts.weeks || 20;
    const startOfWeek = todayStart - new Date(todayStart).getDay() * DAY;
    const heatStart = startOfWeek - (weeks - 1) * 7 * DAY;
    const heat = [];
    for (let i = 0; i < weeks * 7; i++) {
      const tt = heatStart + i * DAY + DAY / 2;
      heat.push({ key: Core.dayKey(tt), t: tt, n: total(byDay.get(Core.dayKey(tt))), future: tt > todayStart + DAY });
    }

    // card maturity + hardest cards
    const cards = this.filterCards({ folder });
    const maturity = { new: 0, learning: 0, young: 0, mature: 0 };
    const hard = [];
    for (const c of cards) {
      const st = this.states[c.id];
      if (!st || st.state === 'new') maturity.new++;
      else if (st.state !== 'review') maturity.learning++;
      else if (st.ivl >= 21) maturity.mature++;
      else maturity.young++;
      if (st && st.lapses) hard.push({ card: c, lapses: st.lapses, ease: st.ease });
    }
    hard.sort((a, b) => b.lapses - a.lapses || a.ease - b.ease);

    const inRange = series.reduce((a, d) => ({ n: a.n + total(d), time: a.time + d.time, days: a.days + (total(d) ? 1 : 0) }), { n: 0, time: 0, days: 0 });
    return { series, buttons, retention, streak: { current, best }, heat, maturity, hardest: hard.slice(0, 5), totals: inRange, cardCount: cards.length };
  }

  refreshStatus() {
    if (!this.statusEl) return;
    this.statusEl.empty();
    if (!this.settings.showStatusBar || !this.ready && !this.cards.size) { this.statusEl.hide(); return; }
    this.statusEl.show();
    const folder = this.settings.lastFolder && this.cardFolders().has(this.settings.lastFolder) ? this.settings.lastFolder : '';
    const d = this.dueToday(folder ? this.filterCards({ folder }) : undefined);
    const total = d.learning + d.review + d.new;
    const icon = this.statusEl.createSpan({ cls: 'pr-status-icon' });
    setIcon(icon, 'layers');
    const where = folder ? ` in ${folder.split('/').pop()}` : '';
    this.statusEl.createSpan({ text: total ? `${total} to review${where}` : `All caught up${where}` });
    this.statusEl.toggleClass('is-due', total > 0);
  }

  /* ------------------------------------------------------------ queue */
  buildQueue(opts) {
    const now = Date.now(), eod = Core.endOfDay(now);
    const cards = this.filterCards(opts);

    const learning = [], review = [], fresh = [];
    for (const c of cards) {
      const k = this.classify(c, now, eod);
      if (k === 'learning') learning.push(c);
      else if (k === 'review') review.push(c);
      else if (k === 'new') fresh.push(c);
    }
    const due = (c) => this.states[c.id].due;
    learning.sort((a, b) => due(a) - due(b));
    review.sort((a, b) => due(a) - due(b));
    if (this.settings.newOrder === 'random') {
      for (let i = fresh.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [fresh[i], fresh[j]] = [fresh[j], fresh[i]]; }
    }
    const rev = opts.cram ? review : review.slice(0, this.reviewsLeftToday());
    const nw = opts.cram ? fresh : fresh.slice(0, this.newLeftToday());

    // interleave: one new card after every few reviews
    const mixed = [];
    const gap = nw.length ? Math.max(1, Math.floor(rev.length / nw.length)) : 0;
    let r = 0, n = 0;
    while (r < rev.length || n < nw.length) {
      for (let i = 0; i < gap && r < rev.length; i++) mixed.push(rev[r++]);
      if (n < nw.length) mixed.push(nw[n++]);
      if (!gap) while (r < rev.length) mixed.push(rev[r++]);
    }
    return [...learning, ...mixed];
  }

  /* ------------------------------------------------------------- views */
  openDecks() {
    const m = new RecallModal(this.app, this);
    m.open();
    return m;
  }

  startReview(opts) {
    const m = new RecallModal(this.app, this);
    m.initial = opts;
    m.open();
    return m;
  }

  async openCard(card) {
    const file = this.app.vault.getAbstractFileByPath(card.path);
    if (!(file instanceof TFile)) return;
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file, { eState: { line: card.line } });
    const view = leaf.view;
    if (view && view.editor) {
      view.editor.setCursor({ line: card.line, ch: 0 });
      view.editor.scrollIntoView({ from: { line: card.line, ch: 0 }, to: { line: card.line, ch: 0 } }, true);
    }
  }

  /* --------------------------------------------- reading view decoration */
  decorate(el, ctx) {
    if (!this.settings.readingView) return;
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!this.deckFor(file)) return;

    // cloze  {{c1::answer::hint}}
    if (this.settings.clozeCards) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement && n.parentElement.closest('code, pre, .pr-cloze'))
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
      });
      const nodes = [];
      while (walker.nextNode()) if (walker.currentNode.nodeValue.includes('{{')) nodes.push(walker.currentNode);
      for (const node of nodes) {
        const text = node.nodeValue;
        const frag = document.createDocumentFragment();
        let last = 0;
        Core.CLOZE_RE.lastIndex = 0;
        let m;
        while ((m = Core.CLOZE_RE.exec(text))) {
          frag.append(text.slice(last, m.index));
          const span = createSpan({ cls: 'pr-cloze', text: m[2] });
          if (m[3]) span.setAttr('data-hint', m[3].trim());
          frag.append(span);
          last = m.index + m[0].length;
        }
        Core.CLOZE_RE.lastIndex = 0;
        if (last === 0) continue;
        frag.append(text.slice(last));
        node.replaceWith(frag);
      }
    }

    // Q::A, Q:::A and multi-line ? cards
    el.querySelectorAll('p, li').forEach((block) => {
      if (block.closest('.callout') && block.closest('.callout').matches('[data-callout="flashcard"], [data-callout="recall"], [data-callout="quiz"], [data-callout="card"]')) return;
      if (block.hasClass('pr-inline-card')) return;
      const kids = Array.from(block.childNodes);
      // multi-line:  text <br> ? <br> text
      const qi = kids.findIndex((n, i) => n.nodeType === 3 && ['?', '??'].includes(n.nodeValue.trim()) && i > 0 && kids[i - 1].nodeName === 'BR');
      if (qi > 0) {
        const rev = kids[qi].nodeValue.trim() === '??';
        const sep = createDiv({ cls: 'pr-sep pr-sep-block', text: rev ? '⇅' : '↓' });
        const ans = createDiv({ cls: 'pr-answer' });
        kids.slice(qi + 1).forEach((n, i) => { if (i === 0 && n.nodeName === 'BR') n.remove(); else ans.append(n); });
        kids[qi - 1].remove();
        kids[qi].replaceWith(sep);
        if (ans.childNodes.length) block.append(ans);   // a list answer is its own block: left unblurred
        block.addClass('pr-inline-card', 'is-multi');
        return;
      }
      // inline: first direct text node holding the separator
      for (let i = 0; i < kids.length; i++) {
        const n = kids[i];
        if (n.nodeType !== 3) { if (n.nodeName === 'UL' || n.nodeName === 'OL') break; continue; }
        const v = n.nodeValue;
        const rIdx = v.indexOf(':::');
        const idx = rIdx >= 0 ? rIdx : v.indexOf('::');
        if (idx < 0) continue;
        const len = rIdx >= 0 ? 3 : 2;
        const after = n.splitText(idx);
        after.nodeValue = after.nodeValue.slice(len);
        const sep = createSpan({ cls: 'pr-sep', text: rIdx >= 0 ? '⇄' : '→' });
        const ans = createSpan({ cls: 'pr-answer' });
        let cur = after;
        while (cur && !(cur.nodeName === 'UL' || cur.nodeName === 'OL')) {
          const next = cur.nextSibling;
          ans.append(cur);
          cur = next;
        }
        n.after(sep);
        sep.after(ans);
        block.addClass('pr-inline-card');
        break;
      }
    });
  }
}

/* ======================================================================= */
class RecallModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.initial = null;
    this.queue = [];
    this.history = [];
    this.current = null;
    this.revealed = false;
    this.done = 0;
    this.sessionStart = 0;
    this.shownAt = 0;
    this.renderComp = null;
    this.mode = 'decks';
    this.onKey = this.onKey.bind(this);
  }

  onOpen() {
    this.modalEl.addClass('pr-modal');
    document.addEventListener('keydown', this.onKey, true);
    if (this.initial) this.beginSession(this.initial);
    else this.renderDecks();
  }

  onClose() {
    document.removeEventListener('keydown', this.onKey, true);
    if (this.renderComp) this.renderComp.unload();
    this.contentEl.empty();
    this.plugin.refreshStatus();
    this.plugin.persist();
  }

  newRenderComp() {
    if (this.renderComp) this.renderComp.unload();
    this.renderComp = new Component();
    this.renderComp.load();
    return this.renderComp;
  }

  async renderMarkdown(md, el, path) {
    const comp = this.renderComp || this.newRenderComp();
    if (MarkdownRenderer.render) await MarkdownRenderer.render(this.app, md, el, path, comp);
    else await MarkdownRenderer.renderMarkdown(md, el, path, comp);
  }

  /* ------------------------------------------------------------ decks */
  renderDecks() {
    this.mode = 'decks';
    const p = this.plugin;
    const el = this.contentEl;
    el.empty();
    this.modalEl.removeClass('is-reviewing', 'is-browsing');

    const head = el.createDiv({ cls: 'pr-header' });
    const icon = head.createDiv({ cls: 'pr-logo' });
    setIcon(icon, 'layers');
    const titles = head.createDiv();
    titles.createDiv({ cls: 'pr-title', text: 'Recall' });
    titles.createDiv({ cls: 'pr-subtitle', text: new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) });

    const all = p.allCards();
    if (!all.length) { this.renderEmpty(el); return; }

    // ----- folder filter (remembered between sessions)
    const folders = p.cardFolders();
    let folder = p.settings.lastFolder || '';
    if (folder && !folders.has(folder)) folder = '';
    this.folder = folder;
    const pick = head.createDiv({ cls: 'pr-folder-pick' });
    const fIcon = pick.createSpan({ cls: 'pr-folder-icon' });
    setIcon(fIcon, 'folder');
    const select = pick.createEl('select', { cls: 'dropdown pr-folder-select', attr: { 'aria-label': 'Only review cards from this folder' } });
    select.createEl('option', { text: `Whole vault (${all.length})`, attr: { value: '' } });
    for (const [f, n] of folders) {
      const depth = f.split('/').length - 1;
      const opt = select.createEl('option', { text: `${' '.repeat(depth)}${f.split('/').pop()} (${n})`, attr: { value: f } });
      if (f === folder) opt.selected = true;
    }
    select.addEventListener('change', () => {
      p.settings.lastFolder = select.value;
      p.requestSave();
      this.renderDecks();
    });
    pick.toggleClass('is-filtered', !!folder);

    const cards = folder ? p.filterCards({ folder }) : all;
    const deckOrder = [...new Set(all.map(c => c.deck))].sort((a, b) => a.localeCompare(b));

    const due = p.dueToday(cards);
    const today = p.today();
    const tiles = el.createDiv({ cls: 'pr-tiles' });
    const tile = (num, label, cls) => {
      const t = tiles.createDiv({ cls: 'pr-tile ' + cls });
      t.createDiv({ cls: 'pr-tile-num', text: String(num) });
      t.createDiv({ cls: 'pr-tile-label', text: label });
    };
    tile(due.review + due.learning, 'Due', 'pr-tile-due');
    tile(due.new, 'New', 'pr-tile-new');
    tile(today.reviews + today.new, 'Studied today', 'pr-tile-today');
    tile(p.streak(), 'Day streak', 'pr-tile-streak');

    // decks
    const decks = new Map();
    for (const c of cards) {
      if (!decks.has(c.deck)) decks.set(c.deck, []);
      decks.get(c.deck).push(c);
    }
    const table = el.createDiv({ cls: 'pr-decks' });
    const hdr = table.createDiv({ cls: 'pr-deck-row pr-deck-head' });
    ['Deck', 'New', 'Learn', 'Due', 'Total'].forEach(h => hdr.createDiv({ text: h }));
    [...decks.keys()].sort((a, b) => a.localeCompare(b)).forEach((name) => {
      const counts = p.countsFor(decks.get(name));
      const row = table.createDiv({ cls: 'pr-deck-row', attr: { tabindex: '0' } });
      const nameEl = row.createDiv({ cls: 'pr-deck-name' });
      nameEl.createSpan({ cls: `pr-deck-dot pr-c${deckOrder.indexOf(name) % 8}` });
      nameEl.createSpan({ text: name });
      row.createDiv({ cls: 'pr-num pr-num-new' + (counts.new ? '' : ' is-zero'), text: String(Math.min(counts.new, p.newLeftToday())) });
      row.createDiv({ cls: 'pr-num pr-num-learn' + (counts.learning ? '' : ' is-zero'), text: String(counts.learning) });
      row.createDiv({ cls: 'pr-num pr-num-due' + (counts.review ? '' : ' is-zero'), text: String(counts.review) });
      row.createDiv({ cls: 'pr-num pr-num-total', text: String(counts.total) });
      const go = () => this.beginSession({ deck: name, folder });
      row.addEventListener('click', go);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });

    // review heatmap + forecast, side by side
    const overview = el.createDiv({ cls: 'pr-overview' });
    const hover = this.makeTooltip(el);
    const act = p.stats({ folder, days: 7, weeks: 16 });
    const hWrap = overview.createDiv({ cls: 'pr-section pr-activity' });
    const hHead = hWrap.createDiv({ cls: 'pr-section-head' });
    hHead.createDiv({ cls: 'pr-section-title', text: 'Reviews · 16 weeks' });
    const more = hHead.createEl('a', { cls: 'pr-more', text: 'Stats →', attr: { href: '#' } });
    more.addEventListener('click', (e) => { e.preventDefault(); this.renderStats(); });
    this.renderHeatmap(hWrap, act.heat, hover);
    const sum = act.heat.reduce((a, h) => a + h.n, 0);
    const legend = hWrap.lastElementChild;
    legend.createSpan({ cls: 'pr-heat-total', text: `${sum} review${sum === 1 ? '' : 's'}` });

    // forecast
    const fc = p.forecast(7, cards);
    const max = Math.max(1, ...fc);
    const fWrap = overview.createDiv({ cls: 'pr-forecast' });
    fWrap.createDiv({ cls: 'pr-section-title', text: 'Next 7 days' });
    const bars = fWrap.createDiv({ cls: 'pr-bars' });
    fc.forEach((n, i) => {
      const col = bars.createDiv({ cls: 'pr-bar-col' });
      col.createDiv({ cls: 'pr-bar-num', text: n ? String(n) : '' });
      const bar = col.createDiv({ cls: 'pr-bar' });
      bar.setCssStyles({ height: `${Math.round((n / max) * 100)}%` });
      const d = new Date(Date.now() + i * Core.DAY);
      col.createDiv({ cls: 'pr-bar-day', text: i === 0 ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' }) });
    });

    const actions = el.createDiv({ cls: 'pr-actions' });
    const total = due.review + due.learning + due.new;
    const where = folder ? ` ${folder.split('/').pop()}` : '';
    const study = actions.createEl('button', { cls: 'mod-cta pr-btn-study', text: total ? `Study${where} · ${total}` : 'All caught up 🎉' });
    study.disabled = !total;
    study.addEventListener('click', () => this.beginSession({ folder }));
    const iconBtn = (icon, label, fn) => {
      const b = actions.createEl('button', { cls: 'pr-btn-stats', attr: { 'aria-label': label } });
      setIcon(b.createSpan({ cls: 'pr-btn-icon' }), icon);
      b.createSpan({ cls: 'pr-btn-label', text: label });
      b.addEventListener('click', fn);
      return b;
    };
    const statsBtn = iconBtn('bar-chart-3', 'Stats', () => this.renderStats());
    const browseBtn = iconBtn('table', 'Browse', () => this.renderBrowse());
    const rescan = actions.createEl('button', { text: 'Rescan' });
    rescan.addEventListener('click', async () => { await p.scanAll(); this.renderDecks(); });
    actions.prepend(statsBtn, browseBtn, rescan);
    actions.createDiv({ cls: 'pr-spacer' });
    actions.append(study);
  }

  /**
   * One floating tooltip per view; returns hover(node, lines).
   * lines: array of strings or { text, b?, swatch? } — built with DOM APIs, never raw HTML strings.
   */
  makeTooltip(el) {
    const tip = el.createDiv({ cls: 'pr-tip' });
    const show = (target, html) => {
      tip.empty();
      for (const ln of html) {
        const row = tip.createDiv();
        if (typeof ln === 'string') { row.setText(ln); continue; }
        if (ln.swatch) row.createSpan({ cls: `pr-swatch pr-s-${ln.swatch}` });
        if (ln.b) row.createEl('b', { text: ln.text }); else row.appendText(ln.text);
      }
      tip.addClass('is-visible');
      const r = target.getBoundingClientRect();
      tip.setCssStyles({ left: `${Math.min(Math.max(r.left + r.width / 2, 80), window.innerWidth - 80)}px`, top: `${r.top - 8}px` });
    };
    const hide = () => tip.removeClass('is-visible');
    return (node, html) => {
      node.addEventListener('mouseenter', () => show(node, html));
      node.addEventListener('mouseleave', hide);
    };
  }

  /** GitHub-style calendar: one column per week, one hue light → dark. */
  renderHeatmap(parent, heat, hover) {
    const max = Math.max(1, ...heat.map(h => h.n));
    const level = (n) => (n === 0 ? 0 : Math.min(4, Math.ceil((n / max) * 4)));
    const wrap = parent.createDiv({ cls: 'pr-heat' });
    const dayLabels = wrap.createDiv({ cls: 'pr-heat-days' });
    ['', 'Mon', '', 'Wed', '', 'Fri', ''].forEach(d => dayLabels.createDiv({ text: d }));
    const grid = wrap.createDiv({ cls: 'pr-heat-grid' });
    heat.forEach((h) => {
      const cell = grid.createDiv({ cls: `pr-heat-cell pr-l${level(h.n)}` + (h.future ? ' is-future' : '') });
      if (!h.future) hover(cell, [{ b: true, text: `${h.n} review${h.n === 1 ? '' : 's'}` }, fmtDay(h.t, true)]);
    });
    const legend = parent.createDiv({ cls: 'pr-heat-legend' });
    legend.createSpan({ text: 'Less' });
    for (let i = 0; i <= 4; i++) legend.createSpan({ cls: `pr-heat-cell pr-l${i}` });
    legend.createSpan({ text: 'More' });
    return legend;
  }

  /* ------------------------------------------------------------ stats */
  renderStats(range) {
    this.mode = 'stats';
    const p = this.plugin;
    const el = this.contentEl;
    el.empty();
    this.modalEl.removeClass('is-reviewing', 'is-browsing');
    this.statsRange = range || this.statsRange || 30;
    const folders = p.cardFolders();
    const folder = p.settings.lastFolder && folders.has(p.settings.lastFolder) ? p.settings.lastFolder : '';
    const s = p.stats({ folder, days: this.statsRange });

    const hover = this.makeTooltip(el);
    const fmtDate = fmtDay;
    const fmtTime = (sec) => sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.round(sec / 60)} min` : `${(sec / 3600).toFixed(1).replace(/\.0$/, '')} h`;

    // ----- header
    const top = el.createDiv({ cls: 'pr-topbar pr-stats-top' });
    const back = top.createDiv({ cls: 'pr-icon-btn', attr: { 'aria-label': 'Back to decks' } });
    setIcon(back, 'arrow-left');
    back.addEventListener('click', () => this.renderDecks());
    const titles = top.createDiv({ cls: 'pr-stats-titles' });
    titles.createDiv({ cls: 'pr-title', text: 'Statistics' });
    titles.createDiv({ cls: 'pr-subtitle', text: folder ? `Folder: ${folder} · ${s.cardCount} cards` : `Whole vault · ${s.cardCount} cards` });
    const seg = top.createDiv({ cls: 'pr-seg', attr: { role: 'tablist' } });
    [[7, '7 days'], [30, '30 days'], [90, '3 months'], [365, '1 year']].forEach(([d, label]) => {
      const b = seg.createEl('button', { cls: 'pr-seg-btn' + (d === this.statsRange ? ' is-active' : ''), text: label });
      b.addEventListener('click', () => this.renderStats(d));
    });

    // ----- tiles
    const tiles = el.createDiv({ cls: 'pr-tiles' });
    const tile = (num, label, cls, sub) => {
      const t = tiles.createDiv({ cls: 'pr-tile ' + cls });
      t.createDiv({ cls: 'pr-tile-num', text: String(num) });
      t.createDiv({ cls: 'pr-tile-label', text: label });
      if (sub) t.createDiv({ cls: 'pr-tile-sub', text: sub });
    };
    const avg = s.totals.days ? Math.round(s.totals.n / s.totals.days) : 0;
    tile(s.totals.n, 'Reviews', 'pr-tile-today', `${avg}/day on days studied`);
    tile(fmtTime(s.totals.time), 'Time studied', 'pr-tile-new', s.totals.n ? `${Math.round(s.totals.time / s.totals.n)}s per card` : '—');
    tile(s.retention == null ? '—' : `${Math.round(s.retention * 100)}%`, 'Retention', 'pr-tile-due', 'review cards not forgotten');
    tile(s.streak.current, 'Day streak', 'pr-tile-streak', `best ${s.streak.best}`);

    // ----- heatmap
    const heatSec = el.createDiv({ cls: 'pr-section' });
    const hHead = heatSec.createDiv({ cls: 'pr-section-head' });
    hHead.createDiv({ cls: 'pr-section-title', text: 'Activity · last 20 weeks' });
    this.renderHeatmap(heatSec, s.heat, hover);

    // ----- reviews per day (stacked: new · learning · review)
    const barSec = el.createDiv({ cls: 'pr-section' });
    const bHead = barSec.createDiv({ cls: 'pr-section-head' });
    bHead.createDiv({ cls: 'pr-section-title', text: this.statsRange > 90 ? 'Reviews per week' : 'Reviews per day' });
    const keyEl = bHead.createDiv({ cls: 'pr-legend' });
    [['new', 'New'], ['learning', 'Learning'], ['review', 'Review']].forEach(([k, label]) => {
      const it = keyEl.createDiv({ cls: 'pr-legend-item' });
      it.createSpan({ cls: `pr-swatch pr-s-${k}` });
      it.createSpan({ text: label });
    });
    let buckets = s.series;
    if (this.statsRange > 90) {          // group a year into weeks
      buckets = [];
      for (let i = 0; i < s.series.length; i += 7) {
        const wk = s.series.slice(i, i + 7);
        buckets.push(wk.reduce((a, d) => ({ t: a.t, end: d.t, new: a.new + d.new, learning: a.learning + d.learning, review: a.review + d.review }), { t: wk[0].t, new: 0, learning: 0, review: 0 }));
      }
    }
    const maxBar = Math.max(1, ...buckets.map(b => b.new + b.learning + b.review));
    const chart = barSec.createDiv({ cls: 'pr-chart' });
    const axis = chart.createDiv({ cls: 'pr-chart-axis' });
    axis.createDiv({ text: String(maxBar) });
    axis.createDiv({ text: String(Math.round(maxBar / 2)) });
    axis.createDiv({ text: '0' });
    const plot = chart.createDiv({ cls: 'pr-chart-plot' });
    plot.createDiv({ cls: 'pr-grid-line', attr: { style: 'bottom:100%' } });
    plot.createDiv({ cls: 'pr-grid-line', attr: { style: 'bottom:50%' } });
    const cols = plot.createDiv({ cls: 'pr-chart-cols' + (buckets.length > 40 ? ' is-dense' : '') });
    buckets.forEach((b) => {
      const col = cols.createDiv({ cls: 'pr-chart-col' });
      const stack = col.createDiv({ cls: 'pr-stack' });
      const sum = b.new + b.learning + b.review;
      stack.setCssStyles({ height: `${(sum / maxBar) * 100}%` });
      ['review', 'learning', 'new'].forEach((k) => {
        if (!b[k]) return;
        stack.createDiv({ cls: `pr-seg-fill pr-s-${k}` }).setCssStyles({ flexGrow: String(b[k]) });
      });
      const when = b.end ? `${fmtDate(b.t)} – ${fmtDate(b.end)}` : fmtDate(b.t, true);
      hover(col, [{ b: true, text: when }, `${sum} total`].concat(sum ? [{ swatch: 'new', text: `${b.new} new` }, { swatch: 'learning', text: `${b.learning} learning` }, { swatch: 'review', text: `${b.review} review` }] : []));
    });
    const xLabels = barSec.createDiv({ cls: 'pr-chart-x' });
    xLabels.createSpan({ text: fmtDate(buckets[0].t) });
    xLabels.createSpan({ text: 'Today' });

    // ----- answer buttons
    const ansSec = el.createDiv({ cls: 'pr-section pr-two-col' });
    [['learning', 'Answers · new & learning cards'], ['review', 'Answers · review cards']].forEach(([k, title]) => {
      const box = ansSec.createDiv({ cls: 'pr-answers' });
      box.createDiv({ cls: 'pr-section-title', text: title });
      const counts = s.buttons[k];
      const sum = counts.reduce((a, b) => a + b, 0);
      RATINGS.forEach((r, i) => {
        const row = box.createDiv({ cls: 'pr-ans-row' });
        row.createDiv({ cls: `pr-ans-label pr-r${r.r}`, text: r.label });
        const track = row.createDiv({ cls: 'pr-ans-track' });
        track.createDiv({ cls: `pr-ans-fill pr-r${r.r}` }).setCssStyles({ width: `${sum ? (counts[i] / sum) * 100 : 0}%` });
        row.createDiv({ cls: 'pr-ans-num', text: sum ? `${counts[i]} · ${Math.round((counts[i] / sum) * 100)}%` : '0' });
      });
    });

    // ----- card maturity
    const matSec = el.createDiv({ cls: 'pr-section' });
    const mHead = matSec.createDiv({ cls: 'pr-section-head' });
    mHead.createDiv({ cls: 'pr-section-title', text: 'Cards' });
    const m = s.maturity;
    const mTotal = Math.max(1, m.new + m.learning + m.young + m.mature);
    const mBar = matSec.createDiv({ cls: 'pr-maturity' });
    const mKey = matSec.createDiv({ cls: 'pr-legend pr-legend-wide' });
    [['new', 'New', 'never reviewed'], ['learning', 'Learning', 'still in short steps'], ['young', 'Young', 'interval under 21 days'], ['mature', 'Mature', 'interval 21 days or more']].forEach(([k, label, desc]) => {
      if (m[k]) {
        const segEl = mBar.createDiv({ cls: `pr-seg-fill pr-s-${k}` });
        segEl.setCssStyles({ flexGrow: String(m[k]) });
        hover(segEl, [{ b: true, text: `${label}: ${m[k]}` }, `${Math.round((m[k] / mTotal) * 100)}% · ${desc}`]);
      }
      const it = mKey.createDiv({ cls: 'pr-legend-item' });
      it.createSpan({ cls: `pr-swatch pr-s-${k}` });
      it.createSpan({ text: `${label} ` });
      it.createSpan({ cls: 'pr-legend-num', text: String(m[k]) });
    });

    // ----- hardest cards
    const hardSec = el.createDiv({ cls: 'pr-section' });
    hardSec.createDiv({ cls: 'pr-section-title', text: 'Most forgotten cards' });
    if (!s.hardest.length) {
      hardSec.createDiv({ cls: 'pr-muted', text: 'Nothing forgotten yet. Cards you answer Again on will show up here.' });
    } else {
      const list = hardSec.createDiv({ cls: 'pr-hard-list' });
      s.hardest.forEach(({ card, lapses, ease }) => {
        const row = list.createDiv({ cls: 'pr-hard-row', attr: { tabindex: '0' } });
        const plain = plainText(card.front);
        const txt = row.createDiv({ cls: 'pr-hard-text' });
        txt.createDiv({ cls: 'pr-hard-q', text: plain.length > 90 ? plain.slice(0, 88) + '…' : plain });
        txt.createDiv({ cls: 'pr-hard-src', text: `${card.deck} · ${card.note}` });
        row.createDiv({ cls: 'pr-hard-lapses', text: `${lapses}× forgotten` });
        row.createDiv({ cls: 'pr-hard-ease', text: `ease ${Math.round(ease * 100)}%` });
        const open = () => { this.current = card; this.editCard(); };
        row.addEventListener('click', open);
        row.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
      });
    }
  }

  /* ----------------------------------------------------------- browse */
  /** Every card in a sortable, searchable table; follows the decks window's folder. */
  renderBrowse() {
    this.mode = 'browse';
    const p = this.plugin;
    const el = this.contentEl;
    el.empty();
    this.modalEl.removeClass('is-reviewing');
    this.modalEl.addClass('is-browsing');

    const folders = p.cardFolders();
    const folder = p.settings.lastFolder && folders.has(p.settings.lastFolder) ? p.settings.lastFolder : '';
    const cards = p.filterCards({ folder });
    const deckOrder = [...new Set(p.allCards().map(c => c.deck))].sort((a, b) => a.localeCompare(b));
    const decks = [...new Set(cards.map(c => c.deck))].sort((a, b) => a.localeCompare(b));
    // filters and sort survive going back to the decks and returning
    const b = this.browse || (this.browse = { q: '', deck: '', state: '', sort: 'note', dir: 1 });
    if (b.deck && !decks.includes(b.deck)) b.deck = '';
    b.limit = BROWSE_PAGE;

    const now = Date.now(), eod = Core.endOfDay(now);
    const rows = cards.map((card) => {
      const st = p.states[card.id];
      const kind = cardKind(st);
      const q = plainText(card.front), a = plainText(card.back);
      return {
        card, st, kind, q, a,
        due: kind === 'new' ? Infinity : st.due,
        hay: [q, a, card.deck, card.note, card.heading || ''].join('\n').toLowerCase(),
      };
    });
    const matchState = (r) => {
      switch (b.state) {
        case '': return true;
        case 'due': return r.kind !== 'new' && r.due <= eod;
        case 'learning': return r.kind === 'learning' || r.kind === 'relearning';
        case 'lapsed': return !!(r.st && r.st.lapses);
        default: return r.kind === b.state;
      }
    };

    // ----- header
    const top = el.createDiv({ cls: 'pr-topbar pr-stats-top' });
    const back = top.createDiv({ cls: 'pr-icon-btn', attr: { 'aria-label': 'Back to decks' } });
    setIcon(back, 'arrow-left');
    back.addEventListener('click', () => this.renderDecks());
    const titles = top.createDiv({ cls: 'pr-stats-titles' });
    titles.createDiv({ cls: 'pr-title', text: 'Cards' });
    titles.createDiv({ cls: 'pr-subtitle', text: folder ? `Folder: ${folder} · ${cards.length} cards` : `Whole vault · ${cards.length} cards` });

    // ----- filters
    const bar = el.createDiv({ cls: 'pr-browse-bar' });
    const search = bar.createEl('input', { cls: 'pr-browse-search', attr: { type: 'search', placeholder: 'Search questions, answers, notes…', 'aria-label': 'Search cards' } });
    search.value = b.q;
    const select = (label, options, value, onChange) => {
      const s = bar.createEl('select', { cls: 'dropdown', attr: { 'aria-label': label } });
      for (const [v, text] of options) {
        const o = s.createEl('option', { text, attr: { value: v } });
        if (v === value) o.selected = true;
      }
      s.addEventListener('change', () => onChange(s.value));
    };
    select('Deck', [['', 'All decks'], ...decks.map(d => [d, d])], b.deck, (v) => { b.deck = v; b.limit = BROWSE_PAGE; refresh(); });
    select('State', STATE_FILTERS, b.state, (v) => { b.state = v; b.limit = BROWSE_PAGE; refresh(); });
    search.addEventListener('input', () => { b.q = search.value; b.limit = BROWSE_PAGE; refresh(); });

    // ----- table
    const count = el.createDiv({ cls: 'pr-browse-count' });
    const wrap = el.createDiv({ cls: 'pr-browse-wrap' });
    const table = wrap.createEl('table', { cls: 'pr-browse' });
    const headRow = table.createEl('thead').createEl('tr');
    const tbody = table.createEl('tbody');
    const more = el.createDiv({ cls: 'pr-browse-more' });

    const renderHead = () => {
      headRow.empty();
      for (const col of BROWSE_COLS) {
        const th = headRow.createEl('th', { cls: `pr-col-${col.key}` + (col.end ? ' is-end' : ''), text: col.label, attr: { tabindex: '0' } });
        if (col.key === b.sort) th.setAttr('aria-sort', b.dir > 0 ? 'ascending' : 'descending');
        const sortBy = () => {
          if (b.sort === col.key) b.dir = -b.dir;
          else { b.sort = col.key; b.dir = col.end ? -1 : 1; }   // numbers: biggest first
          refresh();
        };
        th.addEventListener('click', sortBy);
        th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(); } });
      }
    };

    const td = (tr, key, text, cls) => tr.createEl('td', { cls: `pr-col-${key}` + (cls ? ' ' + cls : ''), text });
    const renderRow = (r) => {
      const { card, st } = r;
      const tr = tbody.createEl('tr', { attr: { tabindex: '0' } });
      tr.createEl('td', { cls: 'pr-col-q' }).createDiv({ cls: 'pr-clip', text: r.q, attr: { title: r.q } });
      tr.createEl('td', { cls: 'pr-col-a' }).createDiv({ cls: 'pr-clip', text: r.a, attr: { title: r.a } });
      const deck = tr.createEl('td', { cls: 'pr-col-deck' }).createDiv({ cls: 'pr-deck-name' });
      deck.createSpan({ cls: `pr-deck-dot pr-c${deckOrder.indexOf(card.deck) % 8}` });
      deck.createSpan({ text: card.deck });
      const note = tr.createEl('td', { cls: 'pr-col-note' }).createDiv({ cls: 'pr-clip', attr: { title: card.path } });
      note.createSpan({ text: card.note });
      if (card.heading) note.createSpan({ cls: 'pr-browse-heading', text: ` › ${card.heading}` });
      tr.createEl('td', { cls: 'pr-col-state' }).createSpan({ cls: `pr-state pr-state-${r.kind}`, text: STATE_LABELS[r.kind] });

      if (r.kind === 'new') td(tr, 'due', '—', 'is-end is-zero');
      else {
        const late = now - st.due;
        const text = late < 0 ? `in ${Core.formatInterval(-late)}` : late < Core.DAY ? 'Now' : `${Core.formatInterval(late)} late`;
        td(tr, 'due', text, 'is-end' + (st.due <= eod ? ' is-due' : '')).setAttr('title', new Date(st.due).toLocaleString());
      }
      td(tr, 'ivl', st && st.ivl ? Core.formatInterval(st.ivl * Core.DAY) : '—', 'is-end' + (st && st.ivl ? '' : ' is-zero'));
      td(tr, 'ease', st && st.ease ? `${Math.round(st.ease * 100)}%` : '—', 'is-end' + (st && st.ease ? '' : ' is-zero'));
      const reps = st ? st.reps || 0 : 0, lapses = st ? st.lapses || 0 : 0;
      td(tr, 'reps', String(reps), 'is-end' + (reps ? '' : ' is-zero'));
      td(tr, 'lapses', String(lapses), 'is-end' + (lapses ? ' is-lapsed' : ' is-zero'));

      const open = () => { this.current = card; this.editCard(); };
      tr.addEventListener('click', open);
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    };

    const refresh = () => {
      const words = b.q.toLowerCase().split(/\s+/).filter(Boolean);
      const list = rows.filter(r =>
        (!b.deck || r.card.deck === b.deck) && matchState(r) && words.every(w => r.hay.includes(w)));
      const col = BROWSE_COLS.find(c => c.key === b.sort) || BROWSE_COLS[3];
      const byNote = BROWSE_COLS[3];
      list.sort((x, y) => (compareBy(col, x, y) || compareBy(byNote, x, y)) * b.dir);

      renderHead();
      tbody.empty();
      list.slice(0, b.limit).forEach(renderRow);
      if (!list.length) {
        tbody.createEl('tr', { cls: 'pr-browse-none' }).createEl('td', { text: 'No cards match these filters.', attr: { colspan: String(BROWSE_COLS.length) } });
      }
      count.setText(list.length === rows.length ? `${rows.length} card${rows.length === 1 ? '' : 's'}` : `${list.length} of ${rows.length} cards`);
      more.empty();
      if (list.length > b.limit) {
        const btn = more.createEl('button', { text: `Show ${Math.min(BROWSE_PAGE, list.length - b.limit)} more` });
        btn.addEventListener('click', () => { b.limit += BROWSE_PAGE; refresh(); });
      }
    };
    refresh();
    if (!(Platform && Platform.isMobile)) search.focus();
  }

  renderEmpty(el) {
    const box = el.createDiv({ cls: 'pr-empty' });
    box.createEl('p', { text: `No flashcards yet. Tag a note with #${this.plugin.settings.tag} and write cards like these:` });
    box.createEl('pre').createEl('code', {
      text: [
        `#${this.plugin.settings.tag}/biology`,
        '',
        'Question::Answer',
        'Term:::Definition          (both directions)',
        'The {{nucleus}} stores DNA.   (cloze)',
        '',
        'Multi-line question',
        '?',
        'Multi-line answer',
        '',
        '> [!flashcard] Question',
        '> Answer',
      ].join('\n'),
    });
  }

  /* ---------------------------------------------------------- session */
  beginSession(opts) {
    this.queue = this.plugin.buildQueue(opts);
    this.sessionOpts = opts;
    this.history = [];
    this.done = 0;
    this.sessionStart = Date.now();
    if (!this.queue.length) {
      new Notice('Prismatica Recall: nothing due here right now.');
      if (this.initial) this.close(); else this.renderDecks();
      return;
    }
    this.mode = 'review';
    this.modalEl.removeClass('is-browsing');
    this.modalEl.addClass('is-reviewing');
    this.next();
  }

  isReady(card, now) {
    const st = this.plugin.states[card.id];
    return !st || st.state === 'new' || st.state === 'review' || st.due <= now;
  }

  next() {
    const now = Date.now();
    let idx = this.queue.findIndex(c => this.isReady(c, now));
    if (idx === -1 && this.queue.length) idx = 0;   // only waiting learning cards: show early
    if (idx === -1) { this.renderDone(); return; }
    this.current = this.queue.splice(idx, 1)[0];
    this.revealed = false;
    this.shownAt = Date.now();
    this.renderCard();
  }

  remainingCounts() {
    const c = { new: 0, learning: 0, review: 0 };
    const all = this.current ? [this.current, ...this.queue] : this.queue;
    for (const card of all) {
      const st = this.plugin.states[card.id];
      if (!st || st.state === 'new') c.new++;
      else if (st.state === 'review') c.review++;
      else c.learning++;
    }
    return c;
  }

  async renderCard() {
    const card = this.current;
    const el = this.contentEl;
    el.empty();
    this.newRenderComp();

    const top = el.createDiv({ cls: 'pr-topbar' });
    const back = top.createDiv({ cls: 'pr-icon-btn', attr: { 'aria-label': 'Back to decks' } });
    setIcon(back, 'arrow-left');
    back.addEventListener('click', () => this.renderDecks());
    const prog = top.createDiv({ cls: 'pr-progress' });
    const left = this.queue.length + 1;
    prog.createDiv({ cls: 'pr-progress-fill' }).setCssStyles({ width: `${Math.round((this.done / (this.done + left)) * 100)}%` });
    const counts = this.remainingCounts();
    const cEl = top.createDiv({ cls: 'pr-counts' });
    const st = this.plugin.states[card.id];
    const kind = !st || st.state === 'new' ? 'new' : st.state === 'review' ? 'review' : 'learning';
    [['new', counts.new], ['learning', counts.learning], ['review', counts.review]].forEach(([k, n]) => {
      cEl.createSpan({ cls: `pr-count pr-count-${k}` + (k === kind ? ' is-current' : ''), text: String(n) });
    });

    const crumb = el.createDiv({ cls: 'pr-crumb' });
    crumb.createSpan({ cls: 'pr-chip', text: card.deck });
    const link = crumb.createSpan({ cls: 'pr-crumb-note', text: card.note + (card.heading ? ' › ' + card.heading : '') });
    link.setAttr('aria-label', 'Open note');
    link.addEventListener('click', () => this.editCard());

    const cardEl = el.createDiv({ cls: `pr-card pr-card-${card.type}` });
    const front = cardEl.createDiv({ cls: 'pr-front markdown-rendered' });
    await this.renderMarkdown(card.front, front, card.path);

    const controls = el.createDiv({ cls: 'pr-controls' });
    if (!this.revealed) {
      const show = controls.createEl('button', { cls: 'mod-cta pr-show' });
      show.createSpan({ text: 'Show answer' });
      show.createSpan({ cls: 'pr-kbd', text: 'Space' });
      show.addEventListener('click', () => this.reveal());
    } else {
      cardEl.createDiv({ cls: 'pr-divider' });
      const backEl = cardEl.createDiv({ cls: 'pr-back markdown-rendered' });
      await this.renderMarkdown(card.back, backEl, card.path);
      const labels = Core.previewIntervals(st, Date.now(), this.plugin.sched);
      RATINGS.forEach((r, i) => {
        const b = controls.createEl('button', { cls: 'pr-rate ' + r.cls });
        b.createDiv({ cls: 'pr-rate-ivl', text: labels[i] });
        b.createDiv({ cls: 'pr-rate-label', text: r.label });
        b.createDiv({ cls: 'pr-kbd', text: r.key });
        b.addEventListener('click', () => this.rate(r.r));
      });
    }

    const foot = el.createDiv({ cls: 'pr-footer' });
    const fbtn = (label, key, fn, disabled) => {
      const b = foot.createEl('button', { cls: 'pr-link' });
      b.createSpan({ text: label });
      b.createSpan({ cls: 'pr-kbd', text: key });
      b.disabled = !!disabled;
      b.addEventListener('click', fn);
    };
    fbtn('Undo', 'U', () => this.undo(), !this.history.length);
    fbtn('Skip', 'S', () => this.skip());
    fbtn('Edit', 'E', () => this.editCard());
    // keep keyboard focus off the buttons so Space/Enter go to our handler only
    if (document.activeElement instanceof HTMLElement && this.modalEl.contains(document.activeElement)) document.activeElement.blur();
  }

  reveal() {
    if (this.mode !== 'review' || this.revealed) return;
    this.revealed = true;
    this.renderCard();
  }

  rate(rating) {
    if (this.mode !== 'review' || !this.revealed || !this.current) return;
    const p = this.plugin;
    const card = this.current;
    const now = Date.now();
    const prev = p.states[card.id];
    const next = Core.answer(prev, rating, now, p.sched);
    const today = p.today();
    const wasNew = !prev || prev.state === 'new';
    const spent = Math.min(60, Math.round((now - this.shownAt) / 1000));

    this.history.push({ card, prev: prev ? Object.assign({}, prev) : undefined, wasNew, spent, queue: this.queue.slice(), done: this.done });
    p.states[card.id] = next;
    if (wasNew) today.new++; else today.reviews++;
    today.time += spent;
    p.log.push({ t: now, id: card.id, r: rating, k: prev ? prev.state : 'new', ivl: next.ivl, s: spent });

    if (next.state !== 'review' && next.due <= Core.endOfDay(now)) {
      // still learning today: put it back in line
      let i = this.queue.findIndex(c => { const s = p.states[c.id]; return s && s.state !== 'review' && s.state !== 'new' && s.due > next.due; });
      if (i === -1) i = this.queue.length;
      this.queue.splice(i, 0, card);
    } else {
      this.done++;
    }
    p.requestSave();
    p.refreshStatus();
    this.next();
  }

  undo() {
    const h = this.history.pop();
    if (!h) return;
    const p = this.plugin;
    if (h.prev) p.states[h.card.id] = h.prev; else delete p.states[h.card.id];
    const today = p.today();
    if (h.wasNew) today.new = Math.max(0, today.new - 1); else today.reviews = Math.max(0, today.reviews - 1);
    today.time = Math.max(0, today.time - h.spent);
    const last = p.log[p.log.length - 1];
    if (last && last.id === h.card.id) p.log.pop();
    this.queue = h.queue;
    this.done = h.done;
    this.current = h.card;
    this.revealed = true;
    this.mode = 'review';
    p.requestSave();
    this.renderCard();
  }

  skip() {
    if (!this.current) return;
    this.queue.push(this.current);
    this.next();
  }

  editCard() {
    const card = this.current;
    if (!card) return;
    this.close();
    this.plugin.openCard(card);
  }

  renderDone() {
    this.mode = 'done';
    this.current = null;
    const el = this.contentEl;
    el.empty();
    this.modalEl.removeClass('is-reviewing', 'is-browsing');
    const box = el.createDiv({ cls: 'pr-done' });
    const icon = box.createDiv({ cls: 'pr-done-icon' });
    setIcon(icon, 'party-popper');
    box.createDiv({ cls: 'pr-title', text: 'Session complete' });
    const mins = Math.max(1, Math.round((Date.now() - this.sessionStart) / 60000));
    box.createDiv({ cls: 'pr-subtitle', text: `${this.done} card${this.done === 1 ? '' : 's'} in ${mins} min · ${this.plugin.streak()} day streak` });
    const p = this.plugin;
    const upcoming = p.allCards().map(c => p.states[c.id]).filter(s => s && s.state !== 'new' && s.due > Date.now()).map(s => s.due);
    if (upcoming.length) box.createDiv({ cls: 'pr-next', text: 'Next card due in ' + Core.formatInterval(Math.min(...upcoming) - Date.now()) });
    const actions = box.createDiv({ cls: 'pr-actions' });
    const decks = actions.createEl('button', { cls: 'mod-cta', text: 'Back to decks' });
    decks.addEventListener('click', () => this.renderDecks());
    const close = actions.createEl('button', { text: 'Close' });
    close.addEventListener('click', () => this.close());
  }

  onKey(e) {
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable="true"]')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (this.mode === 'review' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.undo(); }
      return;
    }
    if (this.mode !== 'review') return;
    const k = e.key.toLowerCase();
    let handled = true;
    if (k === ' ' || k === 'enter') {
      if (!this.revealed) this.reveal(); else this.rate(3);
    } else if (['1', '2', '3', '4'].includes(k)) this.rate(Number(k));
    else if (k === 'u') this.undo();
    else if (k === 's') this.skip();
    else if (k === 'e') this.editCard();
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }
}

/* ======================================================================= */
/** Fuzzy picker of folders that contain flashcards. */
class FolderSuggest extends FuzzySuggestModal {
  constructor(app, plugin, onPick) {
    super(app);
    this.plugin = plugin;
    this.onPick = onPick;
    this.counts = plugin.cardFolders();
    this.setPlaceholder('Review flashcards from which folder?');
  }
  getItems() { return [...this.counts.keys()]; }
  getItemText(folder) { return `${folder} (${this.counts.get(folder)} cards)`; }
  onChooseItem(folder) { this.onPick(folder); }
}

/* ======================================================================= */
class RecallSettingTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }

  display() {
    const { containerEl } = this;
    const p = this.plugin;
    const s = p.settings;
    const save = async (rescan) => { await p.persist(); if (rescan) await p.scanAll(); else p.refreshStatus(); };
    containerEl.empty();

    new Setting(containerEl).setName('Cards').setHeading();
    new Setting(containerEl)
      .setName('Flashcard tag')
      .setDesc('Notes with this tag are scanned for cards. Sub-tags become decks: #flashcards/biology → "biology".')
      .addText(t => t.setPlaceholder('flashcards').setValue(s.tag).onChange(async v => { s.tag = v.trim() || 'flashcards'; await save(true); }));
    new Setting(containerEl)
      .setName('Flashcard folders')
      .setDesc('Optional, comma-separated. Every note in these folders is scanned too; the folder name becomes the deck.')
      .addText(t => t.setPlaceholder('Study, Languages/Spanish').setValue(s.folders).onChange(async v => { s.folders = v; await save(true); }));
    new Setting(containerEl)
      .setName('Callout cards')
      .setDesc('> [!flashcard] / [!recall] / [!quiz] / [!card] callouts become cards (title = question, content = answer).')
      .addToggle(t => t.setValue(s.calloutCards).onChange(async v => { s.calloutCards = v; await save(true); }));
    new Setting(containerEl)
      .setName('Cloze cards')
      .setDesc('{{answer}}, {{c1::answer}} and {{c1::answer::hint}} hide words to fill in.')
      .addToggle(t => t.setValue(s.clozeCards).onChange(async v => { s.clozeCards = v; await save(true); }));
    new Setting(containerEl)
      .setName('Style cards in reading view')
      .setDesc('Show answers blurred until hover in flashcard notes.')
      .addToggle(t => t.setValue(s.readingView).onChange(async v => { s.readingView = v; await save(); }));

    new Setting(containerEl).setName('Daily limits').setHeading();
    new Setting(containerEl)
      .setName('New cards per day')
      .addSlider(sl => sl.setLimits(0, 200, 5).setValue(s.newPerDay).setDynamicTooltip().onChange(async v => { s.newPerDay = v; await save(); }));
    new Setting(containerEl)
      .setName('Maximum reviews per day')
      .addSlider(sl => sl.setLimits(10, 1000, 10).setValue(s.reviewsPerDay).setDynamicTooltip().onChange(async v => { s.reviewsPerDay = v; await save(); }));
    new Setting(containerEl)
      .setName('New card order')
      .addDropdown(d => d.addOption('note', 'In note order').addOption('random', 'Random').setValue(s.newOrder).onChange(async v => { s.newOrder = v; await save(); }));
    new Setting(containerEl)
      .setName('Review folder')
      .setDesc('Only count and review cards from this folder (and its subfolders). You can also switch it from the folder menu at the top of the decks.')
      .addDropdown(d => {
        d.addOption('', 'Whole vault');
        for (const [f, n] of p.cardFolders()) d.addOption(f, `${f} (${n})`);
        d.setValue(p.cardFolders().has(s.lastFolder) ? s.lastFolder : '').onChange(async v => { s.lastFolder = v; await save(); });
      });
    new Setting(containerEl)
      .setName('Show count in status bar')
      .addToggle(t => t.setValue(s.showStatusBar).onChange(async v => { s.showStatusBar = v; await save(); }));

    new Setting(containerEl).setName('Scheduling').setHeading();
    new Setting(containerEl)
      .setName('Learning steps (minutes)')
      .setDesc('How soon a new card comes back before it graduates. Default: 1 10')
      .addText(t => t.setValue(s.learningSteps).onChange(async v => { s.learningSteps = v; await save(); }));
    new Setting(containerEl)
      .setName('Relearning steps (minutes)')
      .setDesc('After you forget a card (Again). Default: 10')
      .addText(t => t.setValue(s.relearningSteps).onChange(async v => { s.relearningSteps = v; await save(); }));
    new Setting(containerEl)
      .setName('Graduating interval (days)')
      .addSlider(sl => sl.setLimits(1, 10, 1).setValue(s.graduatingInterval).setDynamicTooltip().onChange(async v => { s.graduatingInterval = v; await save(); }));
    new Setting(containerEl)
      .setName('Easy interval (days)')
      .addSlider(sl => sl.setLimits(1, 30, 1).setValue(s.easyInterval).setDynamicTooltip().onChange(async v => { s.easyInterval = v; await save(); }));
    new Setting(containerEl)
      .setName('Starting ease (%)')
      .setDesc('Higher = intervals grow faster. Anki default: 250')
      .addSlider(sl => sl.setLimits(130, 350, 10).setValue(s.startingEase).setDynamicTooltip().onChange(async v => { s.startingEase = v; await save(); }));

    new Setting(containerEl).setName('Data').setHeading();
    const ids = new Set(p.allCards().map(c => c.id));
    const orphans = Object.keys(p.states).filter(id => !ids.has(id));
    new Setting(containerEl)
      .setName('Clean up old progress')
      .setDesc(`${Object.keys(p.states).length} cards have progress saved; ${orphans.length} no longer exist in your notes.`)
      .addButton(b => b.setButtonText('Remove unused').setDisabled(!orphans.length).onClick(async () => {
        orphans.forEach(id => delete p.states[id]);
        await save();
        this.display();
      }));
    new Setting(containerEl)
      .setName('Reset all progress')
      .setDesc('Forget every review and start all cards as new. This cannot be undone.')
      .addButton(b => b.setButtonText('Reset').setWarning().onClick(async () => {
        if (!window.confirm('Reset all flashcard progress? This cannot be undone.')) return;
        p.states = {};
        p.days = {};
        p.log = [];
        await save();
        this.display();
      }));
  }
}

module.exports = PrismaticaRecall;

