import type { AddedLine } from "./types.ts";

// Only findings on added lines of a normal unified diff are accepted.
export function addedLines(diff: string): AddedLine[] {
  return scan(diff.split("\n"));
}

function scan(rows: string[], annotate = false): AddedLine[] {
  let file = "", line = 0, inHunk = false;
  const result: AddedLine[] = [];
  for (const [index,s] of rows.entries()) {
    if (s.startsWith("diff --git ")) { file = ""; inHunk = false; continue; }
    if (!inHunk && s.startsWith("+++ ")) {
      file = s.slice(4).replace(/^b\//, "").split("\t")[0];
      if (file === "/dev/null") file = "";
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(s);
    if (hunk) { line = Number(hunk[1]); inHunk = true; continue; }
    if (!inHunk || !file) continue;
    if (s.startsWith("+")) {
      const text = s.slice(1);
      result.push({file,line,text});
      if (annotate) rows[index] = "+" + result.length + " " + text;
      line++;
    }
    else if (s.startsWith(" ")) line++;
    else if (!s.startsWith("-") && !s.startsWith("\\")) inHunk = false;
  }
  return result;
}

// Collapse only redundant Git headers. Keep all hunks, modes, moves and deletions.
export function compactDiff(diff: string): string {
  const rows = diff.split("\n");
  scan(rows,true);
  const output: string[] = [];
  for (let i=0; i<rows.length; i++) {
    const row = rows[i];
    if (row.startsWith("diff --git ")) {
      const j = i + (/^index [a-f\d]+\.\.[a-f\d]+( \d+)?$/.test(rows[i+1]) ? 2 : 1);
      const path = rows[j]?.slice(6);
      if (path && row === `diff --git a/${path} b/${path}` &&
          rows[j] === `--- a/${path}` && rows[j+1] === `+++ b/${path}`) {
        output.push(rows[j+1]);
        i = j+1;
        continue;
      }
    }
    output.push(row);
  }
  return output.join("\n");
}
