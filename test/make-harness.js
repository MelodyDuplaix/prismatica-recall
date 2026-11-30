// Generates recall/test/harness.html: runs the real main.js against a tiny fake
// Obsidian API in a browser so the UI can be screenshotted without Obsidian.
//   node recall/test/make-harness.js
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const shim = String.raw`
// ---------- DOM helpers Obsidian adds ----------
const P = HTMLElement.prototype;
function applyOpts(el, o) {
  if (!o) return el;
  if (typeof o === 'string') { el.className = o; return el; }
  if (o.cls) el.className = Array.isArray(o.cls) ? o.cls.join(' ') : o.cls;
  if (o.text != null) el.textContent = o.text;
  if (o.attr) for (const k in o.attr) el.setAttribute(k, o.attr[k]);
  return el;
}
P.createEl = function (tag, o) { const e = applyOpts(document.createElement(tag), o); this.appendChild(e); return e; };
P.createDiv = function (o) { return this.createEl('div', o); };
P.createSpan = function (o) { return this.createEl('span', o); };
P.empty = function () { this.innerHTML = ''; };
P.addClass = function (...c) { this.classList.add(...c); };
P.removeClass = function (...c) { this.classList.remove(...c); };
P.toggleClass = function (c, v) { this.classList.toggle(c, v); };
P.hasClass = function (c) { return this.classList.contains(c); };
P.setAttr = function (k, v) { this.setAttribute(k, v); };
P.setCssStyles = function (o) { Object.assign(this.style, o); };
P.setText = function (t) { this.textContent = t; };
P.appendText = function (t) { this.append(t); };
P.hide = function () { this.style.display = 'none'; };
P.show = function () { this.style.display = ''; };
window.createDiv = (o) => applyOpts(document.createElement('div'), o);
window.createSpan = (o) => applyOpts(document.createElement('span'), o);

const ICONS = {
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  'party-popper': '<path d="M5.8 11.3 2 22l10.7-3.79"/><path d="M4 3h.01"/><path d="M22 8h.01"/><path d="M15 2h.01"/><path d="M22 20h.01"/><path d="m22 2-2.24.75a2.9 2.9 0 0 0-1.96 3.12c.1.86-.57 1.63-1.45 1.63h-.38c-.86 0-1.6.6-1.76 1.44L14 10"/><path d="M11 13c1.93 1.93 2.83 4.17 2 5-.83.83-3.07-.07-5-2-1.93-1.93-2.83-4.17-2-5 .83-.83 3.07.07 5 2Z"/>',
};
function setIcon(el, name) { el.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>'; }

class TFile { constructor(p, text, tags) { this.path = p; this.text = text; this.tags = tags; this.extension = 'md'; this.basename = p.split('/').pop().replace(/\.md$/, ''); const dir = p.split('/').slice(0, -1); this.parent = { path: dir.join('/') || '/', name: dir.pop() || '' }; } }
class Component { load() {} unload() {} }
class TFolder {}
class Notice { constructor(m) { console.log('Notice:', m); } }
function md(src) {
  // just enough markdown for screenshots
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>');
  const lines = src.split('\n');
  if (lines.every(l => /^\s*[-*] /.test(l))) return '<ul>' + lines.map(l => '<li>' + inline(l.replace(/^\s*[-*] /, '')) + '</li>').join('') + '</ul>';
  return '<p>' + lines.map(inline).join('<br>') + '</p>';
}
const MarkdownRenderer = { render: async (app, src, el) => { el.insertAdjacentHTML('beforeend', md(src)); } };
class Plugin {
  constructor(app) { this.app = app; this._data = null; }
  addRibbonIcon() {}
  addStatusBarItem() { return document.getElementById('statusbar').createDiv({ cls: 'status-bar-item' }); }
  addCommand() {} addSettingTab(t) { window.__settingTab = t; }
  registerMarkdownPostProcessor(fn) { window.__post = fn; }
  registerEvent() {} registerDomEvent(el, ev, fn) { el.addEventListener(ev, fn); } registerInterval() {}
  async loadData() { return window.__seed || null; } async saveData(d) { window.__saved = d; }
}
class Modal {
  constructor(app) { this.app = app; this.modalEl = document.createElement('div'); this.modalEl.className = 'modal'; this.contentEl = this.modalEl.createDiv({ cls: 'modal-content' }); }
  open() { const c = document.createElement('div'); c.className = 'modal-container mod-dim'; c.createDiv({ cls: 'modal-bg' }); c.appendChild(this.modalEl); document.body.appendChild(c); this._c = c; this.onOpen(); }
  close() { this.onClose(); this._c.remove(); }
}
class FuzzySuggestModal extends Modal { setPlaceholder() {} }
class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = document.createElement('div'); } }
class Setting {
  constructor(el) { this.el = el.createDiv({ cls: 'setting-item' }); this.info = this.el.createDiv({ cls: 'setting-item-info' }); this.ctl = this.el.createDiv({ cls: 'setting-item-control' }); }
  setName(n) { this.info.createDiv({ cls: 'setting-item-name', text: n }); return this; }
  setDesc(d) { this.info.createDiv({ cls: 'setting-item-description', text: d }); return this; }
  setHeading() { this.el.classList.add('setting-item-heading'); return this; }
  _c(kind) { const api = new Proxy({}, { get: (t, k) => (...a) => { if (k === 'setValue' || k === 'setButtonText') this.ctl.createSpan({ cls: 'mock-' + kind, text: String(a[0]) }); return api; } }); return api; }
  addText(f) { f(this._c('text')); return this; } addToggle(f) { f(this._c('toggle')); return this; }
  addSlider(f) { f(this._c('slider')); return this; } addDropdown(f) { f(this._c('dropdown')); return this; } addButton(f) { f(this._c('button')); return this; }
}
const getAllTags = (cache) => cache.tags;
const debounce = (fn) => fn;
const OBS = { TFolder, FuzzySuggestModal, Plugin, Modal, Notice, PluginSettingTab, Setting, MarkdownRenderer, TFile, Component, setIcon, getAllTags, debounce };
window.require = (m) => { if (m === 'obsidian') return OBS; throw new Error('no module ' + m); };
`;

const sample = {
  'School/Biology/Cells.md': { tags: ['#flashcards/Biology'], text: `#flashcards/Biology

# Organelles
What is the powerhouse of the cell?::The **mitochondria** — it makes ATP through cellular respiration.
Ribosome:::Site of protein synthesis
The {{c1::nucleus}} stores the cell's {{c2::DNA::molecule}}.

What are the phases of mitosis?
?
- Prophase
- Metaphase
- Anaphase
- Telophase

> [!flashcard] What does ATP stand for?
> Adenosine triphosphate` },
  'Languages/Spanish.md': { tags: ['#flashcards/Spanish'], text: `#flashcards/Spanish
la biblioteca::the library
el ayuntamiento::the town hall
madrugar::to get up early
` },
  'Code/JavaScript.md': { tags: ['#flashcards/JavaScript'], text: `What does \`Array.prototype.map\` return?::A new array with each element transformed
\`const\` vs \`let\`?::\`const\` can't be reassigned` },
  'School/History/World War II.md': { tags: ['#flashcards/History'], text: `WWII started in {{1939}} and ended in {{1945}}.` },
};

const html = `<!doctype html><html><head><meta charset="utf-8">
<style>${read('theme.css')}</style>
<style>${read('recall/styles.css')}</style>
<style>
  /* minimal stand-ins for Obsidian's app.css */
  :root { --font-interface: "Segoe UI", system-ui, sans-serif; --font-monospace: Consolas, monospace; }
  body { margin: 0; font-family: var(--font-interface); font-size: 15px; background: var(--background-primary); color: var(--text-normal); height: 100vh; }
  .modal-container { position: fixed; inset: 0; display: grid; place-items: center; }
  .modal-bg { position: absolute; inset: 0; background: rgba(0,0,0,.55); }
  .modal { position: relative; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 12px; padding: 22px 24px; box-shadow: 0 20px 60px rgba(0,0,0,.4); overflow: auto; }
  button { font: inherit; color: var(--text-normal); background: var(--interactive-normal, var(--background-modifier-form-field)); border: 1px solid var(--background-modifier-border); border-radius: 8px; padding: 6px 14px; cursor: pointer; }
  button.mod-cta { background: var(--interactive-accent); color: var(--text-on-accent); border: none; }
  #statusbar { position: fixed; right: 0; bottom: 0; padding: 4px 12px; background: var(--status-bar-background); color: var(--status-bar-text-color); font-size: 12px; border-top-left-radius: 8px; }
  .note { max-width: 640px; margin: 30px auto; line-height: 1.7; }
  .note h1 { color: var(--h1-color); }
  body.bare .modal-container { position: static; display: block; }
  body.bare .modal-bg, body.bare #statusbar { display: none; }
  body.bare .modal { box-sizing: border-box; width: 100% !important; max-height: none !important; min-height: 100vh; border: none; border-radius: 0; box-shadow: none; padding: 26px 30px; }
  #errors { position: fixed; left: 0; top: 0; color: red; font: 11px monospace; white-space: pre; z-index: 99; }
</style></head>
<body class="theme-dark">
<div id="errors"></div><div id="statusbar"></div><div id="note" class="note"></div>
<script>
window.onerror = (m, s, l, c, e) => { document.getElementById('errors').textContent += (e && e.stack || m) + '\\n'; };
window.addEventListener('unhandledrejection', (e) => { document.getElementById('errors').textContent += 'Promise: ' + (e.reason && e.reason.stack || e.reason) + '\\n'; });
(() => {${shim}})();
const SAMPLE = ${JSON.stringify(sample)};
</script>
<script>
const module = { exports: {} };
${read('recall/main.js')}
window.PrismaticaRecall = module.exports;
</script>
<script>
(async () => {
  const q = new URLSearchParams(location.search);
  document.body.className = 'theme-' + (q.get('mode') || 'dark') + ' ' + (q.get('cls') || '') + (q.get('bare') ? ' bare' : '');
  const { TFile } = require('obsidian');
  const files = Object.entries(SAMPLE).map(([p, v]) => new TFile(p, v.text, v.tags));
  const app = {
    vault: { getMarkdownFiles: () => files, cachedRead: async (f) => f.text, getAbstractFileByPath: (p) => files.find(f => f.path === p) || null, on() {} },
    metadataCache: { getFileCache: (f) => ({ tags: f.tags }), on() {} },
    workspace: { onLayoutReady: (fn) => fn(), getActiveFile: () => files[0], getLeaf: () => ({ openFile: async () => {} }), on() {} },
  };
  // seed progress so decks show a mix of new / learning / due cards
  const now = Date.now(), DAY = 864e5;
  window.__seed = { settings: { lastFolder: q.get('folder') || '' }, cards: {}, days: {} };
  const p = new PrismaticaRecall(app);
  await p.onload();
  for (let i = 0; i < 50; i++) await Promise.resolve();
  const cards = p.allCards();
  cards.forEach((c, i) => {
    if (c.deck === 'Spanish') p.states[c.id] = { state: 'review', due: now - DAY, ivl: 6, ease: 2.5, step: 0, reps: 4, lapses: 0 };
    if (c.deck === 'JavaScript' && i % 2) p.states[c.id] = { state: 'learning', due: now - 60000, ivl: 0, ease: 2.5, step: 1, reps: 1, lapses: 0 };
    if (c.deck === 'History') p.states[c.id] = { state: 'review', due: now + (2 + i % 4) * DAY, ivl: 5, ease: 2.5, step: 0, reps: 3, lapses: 0 };
  });
  const k = (d) => { const x = new Date(now - d * DAY); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  [1, 2, 3, 4, 5].forEach(d => p.days[k(d)] = { new: 5, reviews: 20, time: 300 });
  p.days[k(0)] = { new: 3, reviews: 9, time: 200 };
  // fake review history for the stats page (deterministic)
  let rs = 7; const rnd = () => ((rs = (rs * 16807) % 2147483647) / 2147483647);
  const pickW = (w) => { let x = rnd() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return i; } return w.length - 1; };
  p.log = [];
  for (let d = 140; d >= 0; d--) {
    if (rnd() < 0.22 && d > 0) continue;
    const n = Math.round(4 + rnd() * 30 * (1 - d / 220));
    for (let j = 0; j < n; j++) {
      const c = cards[Math.floor(rnd() * cards.length)];
      const k = ['new', 'learning', 'review'][pickW([2, 3, 6])];
      p.log.push({ t: now - d * DAY - j * 60000, id: c.id, r: 1 + pickW([1.2, 1.4, 6, 1.6]), k, ivl: 3, s: 4 + Math.round(rnd() * 14) });
    }
  }
  cards.slice(0, 4).forEach((c, i) => { p.states[c.id] = Object.assign({ state: 'review', due: now + 3 * DAY, ivl: [3, 40, 12, 60][i], ease: 2.1 + i * 0.1, step: 0, reps: 9, lapses: [5, 3, 2, 1][i] }); });  p.refreshStatus();

  const view = q.get('view') || 'decks';
  if (view === 'check') {
    const res = { folders: [...p.cardFolders()], school: p.buildQueue({ folder: 'School' }).map(c => c.path), schoolBio: p.buildQueue({ folder: 'School/Biology' }).length, all: p.buildQueue({}).length, status: document.getElementById('statusbar').textContent };
    document.getElementById('note').textContent = JSON.stringify(res);
    document.getElementById('errors').dataset.done = '1';
    return;
  }
  const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  if (view === 'reading') {
    const note = document.getElementById('note');
    note.innerHTML = '<div class="markdown-rendered markdown-preview-view"><h1>Organelles</h1>' +
      '<p>What is the powerhouse of the cell?::The <strong>mitochondria</strong></p>' +
      '<p>Ribosome:::Site of protein synthesis</p>' +
      '<p>The {{c1::nucleus}} stores the cell\\'s {{c2::DNA::molecule}}.</p>' +
      '<p>What are the phases of mitosis?<br>?<br>Prophase, metaphase, anaphase, telophase</p></div>';
    window.__post(note, { sourcePath: 'School/Biology/Cells.md' });
    document.getElementById('errors').dataset.done = '1';
    return;
  }
  if (view === 'settings') {
    const t = window.__settingTab; t.display(); document.getElementById('note').appendChild(t.containerEl);
    document.getElementById('errors').dataset.done = '1';
    return;
  }
  const m = p.openDecks(); await tick();
  const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  if (view === 'stats') { m.renderStats(Number(q.get('range') || 30)); await tick(); if (q.get('hover')) { const cols = document.querySelectorAll('.pr-chart-col'); cols[cols.length - 1].dispatchEvent(new MouseEvent('mouseenter')); document.getElementById('note').textContent = 'TIP:' + document.querySelector('.pr-tip').className + '|' + document.querySelector('.pr-tip').textContent; } }
  if (view !== 'decks' && view !== 'stats') {
    m.beginSession({ deck: q.get('deck') || 'Biology' }); await tick();
    const skip = Number(q.get('skip') || 0);
    for (let i = 0; i < skip; i++) { key(' '); await tick(); key('3'); await tick(); }
    if (view === 'back') { key(' '); await tick(); }
    if (view === 'done') { for (let i = 0; i < 40 && m.mode === 'review'; i++) { key(' '); await tick(); key('4'); await tick(); } }
  }
  document.getElementById('errors').dataset.done = '1';
})();
</script></body></html>`;

fs.writeFileSync(path.join(__dirname, 'harness.html'), html);
console.log('Wrote recall/test/harness.html');
