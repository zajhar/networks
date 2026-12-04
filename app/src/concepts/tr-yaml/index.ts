// Concept "tr-yaml": the rails semantics as one YAML document -> rails DSL -> tier-rails engine.
import { parseDocument } from 'yaml';
import type { AppDiagram } from '../../harness/types';
import { compileVia, stripFences, toRails } from '../tr-json/convert';

export function lenientYaml(src: string, notes: string[]): unknown {
  let t = stripFences(src).replace(/[“”]/g, '"').replace(/\t/g, '  ');
  // drop prose before the first top-level key we know
  const k = t.search(/^(plan|title|sub|tiers|sites)\s*:/m);
  if (k > 0) { if (t.slice(0, k).trim()) notes.push('FMT PROSE_BEFORE_YAML ignored'); t = t.slice(k); }
  try {
    const doc = parseDocument(t, { uniqueKeys: false, prettyErrors: false, strict: false });
    for (const e of doc.errors.slice(0, 8)) notes.push(`FMT YAML_ERROR ${e.message.split('\n')[0]}`);
    for (const w of doc.warnings.slice(0, 4)) notes.push(`FMT YAML_WARN ${w.message.split('\n')[0]}`);
    return doc.toJS({ maxAliasCount: -1 }) ?? {};
  } catch (e) {
    notes.push(`FMT YAML_UNPARSEABLE ${(e as Error).message.split('\n')[0]}`);
    return {};
  }
}

export function toDsl(text: string, notes: string[] = []): string {
  return toRails(lenientYaml(text, notes), notes);
}

export async function compile(text: string): Promise<AppDiagram> {
  const notes: string[] = [];
  let dsl = '';
  try { dsl = toDsl(text, notes); } catch (e) { notes.push(`FMT CONVERT_ERROR ${(e as Error).message}`); }
  return compileVia('tr-yaml', dsl, notes);
}
