// Static proof that a test really covers an acceptance criterion. Test text is untrusted data:
// it is only scanned, never executed. Execution evidence comes from the CI check for the head SHA.
import { headerOptionsSkipped } from "./header.ts";
export type SourceFile = { file: string; text: string };
export type Proof = { verified: boolean; reason: string };

const HEADER = /^\s*(?:x?(?:it|test|describe)|(?:it|test|describe)\.\w+)\s*\(/;
/** Skipped by name (`xit`, `it.skip`); skip options inside the call are read by the header lexer. */
const SKIPPED_NAME = /^\s*(?:x(?:it|test|describe)\b|(?:it|test|describe)\.(?:skip|todo)\b)/;
/** A suite registers no test case itself: a describe without test children proves nothing. */
const SUITE = /^\s*(?:x?describe\b|describe\.\w+)/;
const RUNTIME_SKIP = /\bt\.(?:skip|todo)\s*\(/;
const ASSERTION = /\b(?:assert(?:\.\w+)?|expect|should)\s*[.(]|\bt\.(?:assert|equal|ok|deepEqual|throws|is|not)\w*\s*\(/;

/** Comments become blanks of equal length, so layout survives but commented-out tests and ids vanish. */
const blank = (m: string) => m.replace(/[^\n]/g, " ");
export const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:"'`\\])(\/\/.*)$/gm, (_, pre, c) => pre + blank(c));
/** String contents are not code: an assertion-shaped title or message is not an assertion. */
const stripStrings = (s: string) => s.replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""');
/** The id as a whole token, so AC-10 never proves AC-1. */
export const names = (text: string, id: string) => new RegExp("(?<![\\w-])" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\w)").test(text);

type Block = { start: number; end: number; header: string };
const indent = (l: string) => l.length - l.trimStart().length;
const closer = (l: string) => /^\s*[})\]]/.test(l);

/** A block runs from its header to the next non-blank line that is not indented deeper (closers included). */
function blocks(rows: string[]): Block[] {
  return rows.flatMap((row, start) => {
    if (!HEADER.test(row)) return [];
    const next = rows.findIndex((r, j) => j > start && r.trim() && indent(r) <= indent(row));
    const end = next < 0 ? rows.length : closer(rows[next]) && indent(rows[next]) === indent(row) ? next + 1 : next;
    return [{ start, end, header: row }];
  });
}

const blockSkipped = (rows: string[], b: Block) => SKIPPED_NAME.test(rows[b.start]) || headerOptionsSkipped(rows.slice(b.start, b.end).join("\n"));
const norm = (l: string) => stripComments(l).trim();

/** `added` holds the normalized lines this PR added; the id must be on one of them, inside the same enabled test. */
function leafResults(file: string, text: string, id: string, added?: Set<string>, byLine = false) {
  const rows = stripComments(text).split("\n"), all = blocks(rows);
  const inside = (a: Block, b: Block) => a !== b && a.start >= b.start && a.end <= b.end;
  return all.filter(b => !all.some(o => inside(o, b)) && !SUITE.test(b.header)).map(leaf => {
    const chain = all.filter(b => b === leaf || inside(leaf, b));
    const body = rows.slice(leaf.start, leaf.end);
    const at = [...chain.map(b => [b.start, b.header] as const), ...body.map((l, i) => [leaf.start + i, l] as const)].filter(([, l]) => names(l, id));
    // Head files have exact positions: the added line must be at that line number, not merely have the same text.
    const bound = !added || at.some(([i, l]) => added.has(file + "\0" + (byLine ? i + 1 : l.trim())));
    return { skipped: chain.some(b => blockSkipped(rows, b)) || RUNTIME_SKIP.test(stripStrings(body.join("\n"))),
      mentions: at.length > 0 && bound, asserts: ASSERTION.test(stripStrings(body.join("\n"))) };
  });
}

/** `addedLines` are this PR's added lines with their file, so an identical line elsewhere can never stand in for them. */
export function proveCriterion(files: SourceFile[], id: string, addedLines?: { file: string; text: string; line?: number }[], byLine = false): Proof {
  const added = addedLines ? new Set(addedLines.map(l => l.file + "\0" + (byLine ? l.line : norm(l.text)))) : undefined;
  const found = files.flatMap(f => leafResults(f.file, f.text, id, added, byLine)).filter(l => l.mentions);
  if (!found.length) return { verified: false, reason: (added ? "no enabled test block with an added line naming " : "no test names ") + id };
  const live = found.filter(l => !l.skipped);
  if (!live.length) return { verified: false, reason: "every test for " + id + " is skipped" };
  if (!live.some(l => l.asserts)) return { verified: false, reason: "tests for " + id + " contain no assertion" };
  return { verified: true, reason: "an enabled test with assertions names " + id };
}
