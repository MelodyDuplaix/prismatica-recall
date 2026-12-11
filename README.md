# Prismatica Recall

**Spaced-repetition flashcards written right in your Obsidian notes**, scheduled like Anki. Made as a companion to the [Prismatica](https://github.com/br1ghtburn/prismatica) theme, but it works with any theme.

<p align="center">
  <img src="./cover.png" alt="Prismatica Recall preview" width="760">
</p>

<p align="center">
  <img src="./test/shots/decks.png" alt="Deck overview with review calendar" width="370">
  <img src="./test/shots/back.png" alt="Reviewing a card" width="370">
</p>

## Features

- **Write cards anywhere in a note.** Five formats: `Q::A`, two-way `Q:::A`, multi-line `?`, cloze `{{ }}` and callout cards.
- **Anki-style scheduling.** Learning steps, Again / Hard / Good / Easy, an ease factor per card, relearning after lapses, and interval fuzzing so reviews don't bunch up.
- **Decks from tags.** `#flashcards/Spanish` becomes the "Spanish" deck. You can also pick whole folders to scan.
- **Review one folder at a time** from the decks window, by right-clicking a folder, or from the command palette.
- **Statistics page.** A 20-week activity calendar, reviews per day, retention, time studied, answer-button breakdown, card maturity and your most-forgotten cards. It works for the whole vault or one folder.
- **Card browser.** Every card in one table with its deck, note, state, due date, interval, ease, reviews and lapses. Search, filter by deck or state, sort by any column.
- **Deck overview.** Due, new and studied-today counts, a day streak, a 16-week review calendar and a 7-day forecast.
- **Fast reviews from the keyboard**, with undo, skip and "open card in its note".
- **Daily limits** for new cards and reviews.
- **Your notes stay clean.** Progress lives in the plugin's `data.json`; nothing is written into your notes. Renaming a note keeps its cards' progress.
- **Reading view.** Answers and cloze words in flashcard notes are blurred until you hover them.
- **Status bar count** that opens the decks when clicked.

## Gallery

![Card formats](./gallery/images/1-card-formats.png)
![Review flow](./gallery/images/2-review-flow.png)
![Decks, folders and review calendar](./gallery/images/3-decks-and-folders.png)
![Statistics](./gallery/images/4-statistics.png)
![Card styles](./gallery/images/5-card-styles.png)
![Reading view](./gallery/images/6-reading-view.png)

<sub>These images are rendered from the plugin's real code, run in a test page that stands in for Obsidian. Rebuild them with `node gallery/build.js --render`.</sub>

## Writing cards

Tag a note with `#flashcards` (or a sub-tag such as `#flashcards/biology` to choose the deck), then write cards in any of these formats:

```markdown
#flashcards/biology

What is the powerhouse of the cell?::Mitochondria

Ribosome:::Site of protein synthesis          ← makes a card in each direction

What are the phases of mitosis?
?
Prophase, metaphase, anaphase, telophase      ← multi-line; use ?? for both directions

The {{c1::nucleus}} stores the cell's {{c2::DNA}}.    ← cloze: one card per number
Water boils at {{100 °C::temperature}}.               ← text after the 2nd :: is a hint

> [!flashcard] What does ATP stand for?
> Adenosine triphosphate
```

- Bullet points are fine: `- Question::Answer`.
- Callout types that become cards: `flashcard`, `recall`, `quiz` and `card`. A plain `> [!note]` can still hold `Q::A` cards.
- Code blocks, `%% comments %%` and `::` inside `` `inline code` `` are ignored.
- Card answers can use any Markdown: bold, lists, images, LaTeX, links.

## Reviewing

Open the decks with the ribbon icon, the status bar count, or the command palette:

| Command | |
| --- | --- |
| **Open decks** | Deck overview with stats |
| **Review all due cards** | Starts a session across every deck |
| **Review cards in the current note** | Cram one note, ignoring daily limits |
| **Review cards in the current note's folder** | Due cards from that folder and its subfolders |
| **Review cards in a folder…** | Search for any folder that holds cards |
| **Open statistics** | Review history and progress |
| **Browse all cards** | Every card and its scheduling data in a table |
| **Rescan vault for flashcards** | Rebuilds the card list |

### Reviewing only one folder

To study just one subject, limit reviews to a folder. Subfolders are included, so choosing `School` also covers `School/Biology` and `School/History`.

- **Folder menu in the decks window:** pick a folder at the top right. Counts, decks, the forecast and **Study** then only cover that folder. Your choice is remembered, and the status bar shows it ("7 to review in School").
- **Right-click a folder** in the file explorer, then choose **Review flashcards in folder**. Right-click a note to review just that note.
- **Command palette:** *Review cards in a folder…* or *Review cards in the current note's folder*.
- **Settings → Review folder** sets the same filter.

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> / <kbd>Enter</kbd> | Show the answer, then answer **Good** |
| <kbd>1</kbd> – <kbd>4</kbd> | Again · Hard · Good · Easy |
| <kbd>U</kbd> or <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo the last answer |
| <kbd>S</kbd> | Skip the card for now |
| <kbd>E</kbd> | Open the card in its note |

## Statistics

<p align="center"><img src="./test/shots/stats.png" alt="Statistics page" width="520"></p>

Click **Stats** in the decks window, or run *Open statistics*. The page follows the folder chosen in the decks window. Pick a range of 7 days, 30 days, 3 months or 1 year.

| Section | Shows |
| --- | --- |
| Tiles | Reviews · time studied · retention (review cards not forgotten) · current and best streak |
| Activity | Calendar of the last 20 weeks, shaded by number of reviews |
| Reviews per day | Stacked new / learning / review bars (weekly for a 1-year range), with hover details |
| Answers | Again / Hard / Good / Easy share, for learning cards and for review cards |
| Cards | New · learning · young (< 21 days) · mature (≥ 21 days) |
| Most forgotten | Cards with the most lapses; click one to open its note |

Every review is logged in `data.json`, keeping the most recent 100,000.

## Browsing cards

Click **Browse** in the decks window, or run *Browse all cards*. The table lists every card in the folder chosen in the decks window:

| Column | Shows |
| --- | --- |
| Question · Answer | The card's two sides as plain text |
| Deck · Note | Where the card comes from, with the heading it sits under |
| State | New · learning · relearning · young (< 21 days) · mature (≥ 21 days) |
| Due | When it comes back ("in 3d"), or how late it is; hover for the exact date |
| Interval · Ease | Current interval and ease factor |
| Reviews · Lapses | Times answered, and times forgotten (Again on a review card) |

Type in the search box to match questions, answers, notes and decks. Narrow the list by deck, or by state (*Due today*, *New*, *Learning*, *Young*, *Mature*, *Forgotten at least once*). Click a column header to sort, and again to reverse. Click a row to open the card in its note.

## How scheduling works

| State | Again | Hard | Good | Easy |
| --- | --- | --- | --- | --- |
| **New / learning** | Back to the 1st step (1 min) | Repeat the step | Next step (10 min), then graduate to 1 day | Graduate to 4 days |
| **Review** | Lapse: relearn in 10 min, interval × 0.5, ease −20 % | interval × 1.2, ease −15 % | interval × ease (starts at 250 %) | interval × ease × 1.3, ease +15 % |

All of these values can be changed in **Settings → Prismatica Recall**.

## Settings

- **Cards:** flashcard tag · folders to scan · callout cards on/off · cloze cards on/off · reading-view blur
- **Daily limits:** new cards per day (default 20) · maximum reviews per day (default 200) · new-card order (note order / random) · review folder · status bar count
- **Scheduling:** learning steps · relearning steps · graduating interval · easy interval · starting ease
- **Data:** remove progress for cards that no longer exist · reset all progress

## With the Prismatica theme

Prismatica restyles the plugin to match all 25 of its color schemes and adds options under **Style Settings → Prismatica → Flashcards**:

- **Card style:** raised (accent edge) · index card (lined paper) · flat
- **Answer buttons:** tinted · solid · outline
- **Blur:** turn off blurred answers in notes

## Installing

**From GitHub:** download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/br1ghtburn/prismatica-recall/releases/latest).

**Manually:** copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/prismatica-recall/`. Then turn on **Prismatica Recall** under Settings → Community plugins.

## Development

Plain JavaScript with no dependencies.

```bash
node recall/build.js                      # src/core.js + src/plugin.js → main.js
node recall/build.js --install "<vault>"  # also copy into a vault
node --test recall/test/core.test.js      # parser & scheduler tests
node recall/test/make-harness.js          # UI harness (fake Obsidian API) → test/harness.html
```

- `src/core.js` holds the parser and scheduler. It has no Obsidian dependency and is unit-tested.
- **Releasing:** bump the version in `manifest.json` and `versions.json`, run `node build.js`, commit, then push a tag with the same version. GitHub Actions builds, tests, attests and publishes the release.
- `src/plugin.js` holds the Obsidian integration: scanning, review window, settings, status bar and reading view.

## License

MIT
