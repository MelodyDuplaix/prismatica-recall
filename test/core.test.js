'use strict';
// Run:  node --test recall/test
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');

const NOTE = `---
tags: [flashcards/biology]
---
#flashcards/biology

# Cells
What is the powerhouse of the cell?::Mitochondria
- List item question::List item answer
Mitosis:::Cell division producing two identical cells
\`std::vector\` in C++ is a?::Dynamic array

What are the phases of mitosis?
?
Prophase, metaphase,
anaphase, telophase

Organelle
??
Mitochondria

## Cloze
The {{c1::nucleus}} stores {{c2::DNA::molecule}}.
Water boils at {{100 °C}} and freezes at {{0 °C}}.

> [!flashcard] What does ATP stand for?
> Adenosine triphosphate

> [!recall]
> Who discovered penicillin?
> Alexander Fleming

> [!note] Ordinary callout
> Inside a note::still a card

\`\`\`js
const notACard = a::b;
\`\`\`

%% hidden::comment %%
Just a sentence with a URL https://example.com and no card.
`;

test('parses every card type', () => {
  const cards = C.parseCards(NOTE);
  const summary = cards.map(c => `${c.type}|${c.front}|${c.back}`);
  assert.ok(summary.includes('basic|What is the powerhouse of the cell?|Mitochondria'));
  assert.ok(summary.includes('basic|List item question|List item answer'));
  assert.ok(summary.includes('basic|Mitosis|Cell division producing two identical cells'));
  assert.ok(summary.includes('reversed|Cell division producing two identical cells|Mitosis'));
  assert.ok(summary.includes('basic|`std::vector` in C++ is a?|Dynamic array'), 'separator inside inline code is ignored');
  assert.ok(summary.includes('multi|What are the phases of mitosis?|Prophase, metaphase,\nanaphase, telophase'));
  assert.ok(summary.includes('multi|Organelle|Mitochondria'));
  assert.ok(summary.includes('multi-rev|Mitochondria|Organelle'));
  assert.ok(summary.includes('callout|What does ATP stand for?|Adenosine triphosphate'));
  assert.ok(summary.includes('callout|Who discovered penicillin?|Alexander Fleming'));
  assert.ok(summary.includes('basic|Inside a note|still a card'), 'cards inside ordinary callouts');
  assert.ok(!summary.some(s => s.includes('notACard')), 'code blocks skipped');
  assert.ok(!summary.some(s => s.includes('hidden')), 'comments skipped');
  assert.ok(!summary.some(s => s.includes('example.com')));
});

test('cloze cards: numbered groups, hints, auto groups', () => {
  const cloze = C.parseCards(NOTE).filter(c => c.type === 'cloze');
  assert.equal(cloze.length, 4);
  const [c1, c2, a1, a2] = cloze;
  assert.equal(c1.front, 'The <span class="pr-cloze-blank">[…]</span> stores DNA.');
  assert.equal(c1.back, 'The <span class="pr-cloze-answer">nucleus</span> stores DNA.');
  assert.equal(c2.front, 'The nucleus stores <span class="pr-cloze-blank">[molecule]</span>.');
  assert.ok(a1.front.includes('[…]</span> and freezes at 0 °C'));
  assert.ok(a2.front.startsWith('Water boils at 100 °C and freezes at <span'));
  assert.notEqual(c1.keySource, c2.keySource);
});

test('headings and line numbers are tracked', () => {
  const cards = C.parseCards(NOTE);
  const p = cards.find(c => c.front.startsWith('What is the powerhouse'));
  assert.equal(p.heading, 'Cells');
  assert.equal(NOTE.split('\n')[p.line], 'What is the powerhouse of the cell?::Mitochondria');
  assert.equal(cards.find(c => c.type === 'cloze').heading, 'Cloze');
});

test('callout cards can be disabled', () => {
  const cards = C.parseCards(NOTE, { callouts: false });
  assert.ok(!cards.some(c => c.type === 'callout'));
});

const NOW = new Date(2026, 0, 1, 12, 0).getTime();
const mins = (st) => Math.round((st.due - NOW) / C.MIN);
const days = (st) => Math.round((st.due - NOW) / C.DAY);

test('new card learning steps', () => {
  assert.equal(mins(C.answer(null, 1, NOW)), 1);
  assert.equal(mins(C.answer(null, 2, NOW)), 6);
  const g1 = C.answer(null, 3, NOW);
  assert.equal(g1.state, 'learning');
  assert.equal(mins(g1), 10);
  const g2 = C.answer(g1, 3, NOW);
  assert.equal(g2.state, 'review');
  assert.equal(days(g2), 1);
  const easy = C.answer(null, 4, NOW);
  assert.equal(easy.state, 'review');
  assert.equal(days(easy), 4);
});

test('review intervals grow and order Hard < Good < Easy', () => {
  const st = { state: 'review', ivl: 10, ease: 2.5, due: NOW, step: 0, reps: 5, lapses: 0 };
  const mid = () => 0.5;
  const [h, g, e] = [2, 3, 4].map(r => C.answer(st, r, NOW, null, mid).ivl);
  assert.equal(h, 12);
  assert.equal(g, 25);
  assert.equal(e, 33);
  assert.ok(h < g && g < e);
  assert.equal(C.answer(st, 2, NOW).ease, 2.35);
  assert.equal(C.answer(st, 4, NOW).ease, 2.65);
  assert.equal(st.ivl, 10, 'input state not mutated');
});

test('lapse goes to relearning, then back to review at half interval', () => {
  const st = { state: 'review', ivl: 20, ease: 2.5, due: NOW, step: 0, reps: 5, lapses: 0 };
  const lapsed = C.answer(st, 1, NOW);
  assert.equal(lapsed.state, 'relearning');
  assert.equal(lapsed.lapses, 1);
  assert.equal(lapsed.ease, 2.3);
  assert.equal(mins(lapsed), 10);
  const back = C.answer(lapsed, 3, NOW);
  assert.equal(back.state, 'review');
  assert.equal(back.ivl, 10);
});

test('ease never drops below minimum; interval capped', () => {
  let st = { state: 'review', ivl: 5, ease: 1.35, due: NOW, step: 0, reps: 1, lapses: 0 };
  st = C.answer(st, 2, NOW);
  assert.equal(st.ease, 1.3);
  const big = C.answer({ state: 'review', ivl: 30000, ease: 3, due: NOW }, 4, NOW);
  assert.equal(big.ivl, 36500);
});

test('interval labels', () => {
  assert.deepEqual(C.previewIntervals(null, NOW), ['1m', '6m', '10m', '4d']);
  assert.equal(C.formatInterval(45 * C.DAY), '1.5mo');
  assert.equal(C.formatInterval(730 * C.DAY), '2y');
  assert.equal(C.formatInterval(3 * 60 * C.MIN), '3h');
});

test('dates', () => {
  assert.equal(C.dayKey(NOW), '2026-01-01');
  assert.equal(C.endOfDay(NOW) - C.startOfDay(NOW), C.DAY - 1);
});
