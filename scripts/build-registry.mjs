// Regenerates js/core/games.js from the files in js/games/, ordered by category then name.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'js/games');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.startsWith('_') && !f.startsWith('.')).sort();
const mods = [];
for (const f of files) {
  const m = (await import(pathToFileURL(path.join(dir, f)).href)).default;
  if (!m || !m.id) throw new Error(`${f} has no default export with an id`);
  if (m.id !== f.replace(/\.js$/, '')) throw new Error(`${f}: id "${m.id}" must match the file name`);
  mods.push({ f, id: m.id, name: m.name, category: m.category });
}
const order = { party: 0, card: 1, board: 2, dice: 3 };
mods.sort((a, b) => (order[a.category] - order[b.category]) || a.name.localeCompare(b.name));
const out = `// Game registry. Regenerate with: node scripts/build-registry.mjs\n${mods.map((m) => `import ${m.id} from '../games/${m.f}';`).join('\n')}\n\nexport const GAMES = [${mods.map((m) => m.id).join(', ')}];\n`;
fs.writeFileSync(path.join(root, 'js/core/games.js'), out);
console.log(`registry: ${mods.length} games`);
