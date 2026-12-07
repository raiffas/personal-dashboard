// Data-access layer for the notebook page, backed by SQLite (node:sqlite).
// One file/DB per domain, same split as notesDb.ts and calendarDb.ts.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

const DB_PATH = path.join(import.meta.dirname, "..", "..", "data", "notebook.db");
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

// One row per page, keyed by its 0-based position, so a save only rewrites
// the page that changed.
db.exec(`
  CREATE TABLE IF NOT EXISTS notebook_pages (
    idx INTEGER PRIMARY KEY,
    text TEXT NOT NULL DEFAULT ''
  )
`);

const listStmt = db.prepare("SELECT idx, text FROM notebook_pages ORDER BY idx");
const upsertStmt = db.prepare("INSERT OR REPLACE INTO notebook_pages (idx, text) VALUES (?, ?)");

// Returns every page in order. Always an even length (at least 2), because
// the UI shows pages in pairs; missing rows come back as blank pages.
export function listNotebookPages(): string[] {
  const rows = listStmt.all() as unknown as { idx: number; text: string }[];
  const last = rows.at(-1)?.idx ?? -1;
  const length = Math.max(2, Math.ceil((last + 1) / 2) * 2);
  const pages = new Array<string>(length).fill("");
  for (const row of rows) pages[row.idx] = row.text;
  return pages;
}

// Creates or overwrites one page. No version history.
export function upsertNotebookPage(index: number, text: string): void {
  upsertStmt.run(index, text);
}
