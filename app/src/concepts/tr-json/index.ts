// Concept "tr-json": the rails semantics as one JSON object -> rails DSL -> tier-rails engine.
import type { AppDiagram } from '../../harness/types';
import { compileVia, stripFences, toRails } from './convert';

// Lenient JSON: comments, trailing commas, smart quotes, unquoted keys, single-quoted strings, missing closers.
export function lenientJson(src: string, notes: string[]): unknown {
  let t = stripFences(src).replace(/[“”]/g, '"');
  const s = t.indexOf('{'), e = t.lastIndexOf('}');
  if (s < 0) { notes.push('FMT NO_JSON_OBJECT'); return {}; }
  if (s > 0 && t.slice(0, s).trim()) notes.push('FMT PROSE_BEFORE_JSON ignored');
  t = e > s ? t.slice(s, e + 1) : t.slice(s);
  try { return JSON.parse(t); } catch { /* repair below */ }
  // single pass over the text, outside strings: drop comments, convert 'x' strings, quote bare keys, drop trailing commas
  let o = ''; let i = 0; const n = t.length;
  while (i < n) {
    const c = t[i];
    if (c === '"' || c === "'") {
      let j = i + 1; let body = '';
      while (j < n && t[j] !== c) { if (t[j] === '\\') { body += t[j] + (t[j + 1] ?? ''); j += 2; continue; } if (t[j] === '\n') body += '\\n'; else body += c === "'" && t[j] === '"' ? '\\"' : t[j]; j++; }
      o += '"' + body + '"'; i = j + 1; continue;
    }
    if (c === '/' && t[i + 1] === '/') { while (i < n && t[i] !== '\n') i++; continue; }
    if (c === '/' && t[i + 1] === '*') { const k = t.indexOf('*/', i + 2); i = k < 0 ? n : k + 2; continue; }
    if (c === '#') { while (i < n && t[i] !== '\n') i++; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (j < n && /[\w$-]/.test(t[j])) j++;
      const word = t.slice(i, j); let k = j; while (k < n && /\s/.test(t[k])) k++;
      o += t[k] === ':' && !['true', 'false', 'null'].includes(word) ? `"${word}"` : word; i = j; continue;
    }
    o += c; i++;
  }
  o = o.replace(/,(\s*[}\]])/g, '$1');
  try { const v = JSON.parse(o); notes.push('FMT JSON_REPAIRED'); return v; } catch { /* try closing */ }
  // close unbalanced brackets (truncated output)
  const stack: string[] = []; let inStr = false;
  for (let k = 0; k < o.length; k++) {
    const c = o[k];
    if (inStr) { if (c === '\\') k++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') stack.push('}'); else if (c === '[') stack.push(']'); else if (c === '}' || c === ']') stack.pop();
  }
  const closed = (inStr ? o + '"' : o).replace(/,\s*$/, '') + stack.reverse().join('');
  try { const v = JSON.parse(closed.replace(/,(\s*[}\]])/g, '$1')); notes.push('FMT JSON_TRUNCATED closed brackets'); return v; } catch (err) {
    notes.push(`FMT JSON_UNPARSEABLE ${(err as Error).message}`); return {};
  }
}

export function toDsl(text: string, notes: string[] = []): string {
  return toRails(lenientJson(text, notes), notes);
}

export async function compile(text: string): Promise<AppDiagram> {
  const notes: string[] = [];
  let dsl = '';
  try { dsl = toDsl(text, notes); } catch (e) { notes.push(`FMT CONVERT_ERROR ${(e as Error).message}`); }
  return compileVia('tr-json', dsl, notes);
}
