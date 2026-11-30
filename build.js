// Builds main.js (single CommonJS file Obsidian loads) from src/core.js + src/plugin.js.
//   node recall/build.js [--install "<vault path>"]
'use strict';
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const core = fs.readFileSync(path.join(dir, 'src', 'core.js'), 'utf8').replace(/^'use strict';\s*/, '');
const plugin = fs.readFileSync(path.join(dir, 'src', 'plugin.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));

const out = `/*! Prismatica Recall v${manifest.version} — spaced repetition for Obsidian. MIT License. */
'use strict';
const Core = (function () {
  const module = { exports: {} };
${core}
  return module.exports;
})();

${plugin}
`;
fs.writeFileSync(path.join(dir, 'main.js'), out);
console.log(`Built recall/main.js (${out.length.toLocaleString()} bytes)`);

const i = process.argv.indexOf('--install');
if (i > -1) {
  const vault = process.argv[i + 1];
  const target = path.join(vault, '.obsidian', 'plugins', manifest.id);
  fs.mkdirSync(target, { recursive: true });
  for (const f of ['main.js', 'manifest.json', 'styles.css']) fs.copyFileSync(path.join(dir, f), path.join(target, f));
  console.log(`Installed to ${target}`);
}
