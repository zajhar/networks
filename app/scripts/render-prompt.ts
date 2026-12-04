// Usage: npx tsx scripts/render-prompt.ts <conceptId>  -> ../runs/<conceptId>/system.md (catalog injected)
import fs from 'node:fs'; import { catalogBrief } from '../src/catalog/arista';
const id = process.argv[2];
const src = fs.readFileSync(`src/concepts/${id}/PROMPT.md`, 'utf8');
fs.mkdirSync(`../runs/${id}`, { recursive: true });
fs.writeFileSync(`../runs/${id}/system.md`, src.replaceAll('{{CATALOG}}', catalogBrief()));
console.log(`../runs/${id}/system.md`);
