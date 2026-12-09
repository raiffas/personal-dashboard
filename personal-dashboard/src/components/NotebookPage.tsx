import { useEffect, useRef, useState } from "react";
import NotebookMarkdown from "./NotebookMarkdown";
import NotebookCheatsheet from "./NotebookCheatsheet";

// A page is listed in the contents only if its first line is this marker.
const TOC_RE = /^\s*\/tableOfContents[ \t]+(.+)/;
// Remembers the open spread so the notebook reopens where it was left.
const SPREAD_KEY = "notebook-spread-v1";
// Pause in typing before an edit is sent to the server.
const SAVE_DELAY_MS = 600;

// Edits not yet confirmed by the server, keyed by page index. Module-level so
// they survive navigating away from the notebook and back.
const unsaved = new Map<number, string>();
// Saves run one after another, so an older request can't overwrite a newer one.
let saveChain: Promise<boolean> = Promise.resolve(true);

// Sends one page to the server; throws if it wasn't saved.
async function putPage(index: number, text: string, keepalive = false): Promise<void> {
  const res = await fetch(`/api/notebook/pages/${index}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    keepalive, // lets the request finish while the tab is closing
  });
  if (!res.ok) throw new Error();
}

// Saves everything pending. Resolves false if any page failed; failed pages
// stay in `unsaved` and are retried on the next flush.
function flushSaves(): Promise<boolean> {
  saveChain = saveChain.then(async () => {
    let ok = true;
    for (const [index, text] of [...unsaved]) {
      try {
        await putPage(index, text);
        // Only clear it if nothing newer was typed while the request ran.
        if (unsaved.get(index) === text) unsaved.delete(index);
      } catch {
        ok = false;
      }
    }
    return ok;
  });
  return saveChain;
}

// Returns the table-of-contents name of a page, or null if it has no marker.
function tocName(text: string): string | null {
  return text.match(TOC_RE)?.[1]?.trim() || null;
}

// Reads the remembered spread; falls back to the first one.
function loadSpread(): number {
  try {
    return Math.max(0, parseInt(localStorage.getItem(SPREAD_KEY) ?? "0", 10) || 0);
  } catch {
    return 0; // storage can be unavailable (private browsing, blocked)
  }
}

type View = "raw" | "rendered";

// Where the cursor was: which page, and the character offset within it.
type Caret = { index: number; position: number };

type SheetProps = {
  index: number;
  text: string;
  view: View;
  // Set when this page's editor should take focus as it appears.
  focusAt: number | null;
  onFocused: () => void; // the focus request has been used up
  onFocus: () => void;
  onChange: (text: string) => void;
  onBlur: () => void;
  onEdit: () => void;
};

// One sheet of paper: optional contents tag, editor or rendered body, page number.
function Sheet({ index, text, view, focusAt, onFocused, onFocus, onChange, onBlur, onEdit }: SheetProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const name = tocName(text);

  // Runs when the editor appears (not on each keystroke) to restore the cursor.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || focusAt === null) return;
    el.focus();
    el.setSelectionRange(focusAt, focusAt);
    // One-shot, so a later remount of this page doesn't steal focus again.
    onFocused();
  }, [view]);

  // The marker line is shown as the tag, so it's dropped from the rendered body.
  const body = name ? text.replace(/^\s*\/tableOfContents[^\n]*\n?/, "") : text;

  return (
    <section className="nb-sheet" aria-label={`page ${index + 1}`}>
      <div className="nb-sheet-body">
        {name && <span className="nb-tag">{name}</span>}
        {view === "raw" ? (
          <textarea
            ref={textareaRef}
            data-index={index}
            className="nb-textarea"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            onFocus={onFocus}
            spellCheck={false}
            aria-label={`page ${index + 1} source`}
            placeholder="jot ur thoughts… markdown and $latex$ welcome"
          />
        ) : (
          <div className="nb-md" onDoubleClick={onEdit} title="double-click to edit">
            {body.trim() ? (
              <NotebookMarkdown source={body} idPrefix={`page-${index}-`} />
            ) : (
              <p className="nb-blank">blank page, double-click to write</p>
            )}
          </div>
        )}
      </div>
      <div className="nb-page-num">{index + 1}</div>
    </section>
  );
}

// Two-page markdown + LaTeX journal. Day/night colors come from the app-wide
// data-mode variables, so this page needs no mode prop.
const NotebookPage = () => {
  // null until loaded: nothing is editable before then, so a failed or slow
  // load can never overwrite saved pages with blanks.
  const [pages, setPages] = useState<string[] | null>(null);
  const [spread, setSpread] = useState(loadSpread);
  // Raw/rendered state per side (0 left, 1 right), so one page can be edited
  // while the other stays rendered. Kept across page turns, like the old global view.
  const [raw, setRaw] = useState<[boolean, boolean]>([false, false]);
  const [tocOpen, setTocOpen] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  // Cursor position when the editor was last left via the keyboard shortcut.
  const caretRef = useRef<Caret | null>(null);
  // Page to focus after the shortcut switches to raw; null for mouse switches.
  const [focusTarget, setFocusTarget] = useState<Caret | null>(null);

  // Which side (0 left, 1 right) the cheatsheet is covering; null when closed.
  const [cheatSide, setCheatSide] = useState<0 | 1 | null>(null);
  // The page most recently typed in, so the cheatsheet can take the other one.
  const editingRef = useRef<number | null>(null);

  const total = pages?.length ?? 0;
  const lastSpread = Math.max(0, total / 2 - 1);

  // Runs the pending saves and reflects the outcome in the toolbar.
  function save() {
    flushSaves().then((ok) => setSaveError(!ok));
  }

  // Load after any in-flight saves, then lay still-unsaved edits on top so
  // leaving and returning never shows (or re-saves) stale text.
  useEffect(() => {
    let cancelled = false;
    flushSaves()
      .then(() => fetch("/api/notebook/pages"))
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const loaded: string[] = (await res.json()).pages;
        if (cancelled) return;
        for (const [index, text] of unsaved) {
          while (loaded.length <= index) loaded.push("", "");
          loaded[index] = text;
        }
        setPages(loaded);
        // The remembered spread may be past the end (e.g. a different database).
        setSpread((s) => Math.min(s, loaded.length / 2 - 1));
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced autosave: each change to `pages` restarts the timer.
  useEffect(() => {
    if (!unsaved.size) return;
    const timer = setTimeout(save, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pages]);

  // Don't wait for the timer when leaving: flush on route change (cleanup) and
  // on tab close (pagehide, which needs keepalive requests sent immediately).
  useEffect(() => {
    function onPageHide() {
      for (const [index, text] of unsaved) putPage(index, text, true).catch(() => {});
    }
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      flushSaves();
    };
  }, []);

  // Remember the spread, but only once loaded so it isn't clobbered early.
  useEffect(() => {
    if (!pages) return;
    try {
      localStorage.setItem(SPREAD_KEY, String(spread));
    } catch {
      // Not being able to remember the spread is harmless.
    }
  }, [pages, spread]);

  // Every spread opens fresh: both pages rendered and none active, even when
  // returning to one that was being edited. Edits are already queued, so just save.
  useEffect(() => {
    setRaw([false, false]);
    editingRef.current = null;
    save();
  }, [spread]);

  // Moves to a spread, clamped to the notebook's range.
  function goTo(target: number) {
    setSpread(Math.max(0, Math.min(target, lastSpread)));
  }

  // Esc closes the contents; arrow keys turn pages unless the user is typing.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setTocOpen(false);
        setCheatSide(null);
      }
      // Leave shortcuts such as Alt+Left (browser back) alone.
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowLeft") setSpread((s) => Math.max(0, s - 1));
      if (e.key === "ArrowRight") setSpread((s) => Math.min(lastSpread, s + 1));
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lastSpread]);

  // Opens the cheatsheet over the page not being edited, or closes it. With no
  // page typed in on this spread, the left counts as current, so it goes right.
  function toggleCheatsheet() {
    const editing = editingRef.current;
    const editingRight = editing !== null && editing === spread * 2 + 1;
    setCheatSide((side) => (side !== null ? null : editingRight ? 0 : 1));
  }

  // Ctrl+/ is the usual "help" chord, one-handed with right Ctrl, and unused by
  // Windows.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "/" || !e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      if (e.target instanceof Element && e.target.closest(".notes-dialog")) return;
      e.preventDefault();
      toggleCheatsheet();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [spread]);

  // Ctrl+Enter flips the active page (the one last typed in or double-clicked on
  // this spread) between raw and rendered, leaving the other page alone. With no
  // active page yet, it flips both. Chosen because it's a one-hand chord (right
  // Ctrl + Enter) that neither Windows nor the browser uses here.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Enter" || !e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.repeat) return;
      // Leave the Ctrl+Alt+T scratchpad alone when it's open over the notebook.
      if (e.target instanceof Element && e.target.closest(".notes-dialog")) return;
      e.preventDefault();

      const left = spread * 2;
      const editing = editingRef.current;
      // Active only if it's on screen and not hidden behind the cheatsheet.
      const activeSide =
        editing !== null && Math.floor(editing / 2) === spread && editing - left !== cheatSide
          ? editing - left
          : null;

      // Note the cursor before a textarea unmounts, so we can return to it later.
      const rememberCaret = () => {
        const el = document.activeElement;
        if (el instanceof HTMLTextAreaElement && el.dataset.index) {
          caretRef.current = { index: Number(el.dataset.index), position: el.selectionStart };
        }
      };

      if (activeSide === null) {
        // No active page: both go raw, or both go back if they already are.
        if (raw[0] && raw[1]) {
          rememberCaret();
          setRaw([false, false]);
          save();
          return;
        }
        // Focus the left page, unless the cheatsheet covers it.
        const open = cheatSide === 0 ? left + 1 : left;
        setFocusTarget({ index: open, position: pages?.[open]?.length ?? 0 });
        setRaw([true, true]);
        return;
      }

      // Update just the active side, leaving the other as it was.
      const setSide = (value: boolean) =>
        setRaw((r) => (activeSide === 0 ? [value, r[1]] : [r[0], value]));

      if (raw[activeSide]) {
        rememberCaret();
        setSide(false);
        save();
        return;
      }
      // Back to raw at the remembered cursor if it was on this page, else the end.
      const last = caretRef.current;
      const position = last?.index === editing ? last.position : (pages?.[editing!]?.length ?? 0);
      setFocusTarget({ index: editing!, position });
      setSide(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [raw, spread, pages, cheatSide]);

  // Double-click: this page becomes raw and active, with the cursor at the end.
  function editSide(side: 0 | 1, index: number) {
    editingRef.current = index;
    setFocusTarget({ index, position: pages?.[index]?.length ?? 0 });
    setRaw((r) => (side === 0 ? [true, r[1]] : [r[0], true]));
  }

  // Records an edit locally and queues it for saving.
  function editPage(index: number, text: string) {
    unsaved.set(index, text);
    setPages((ps) => ps && ps.map((p, i) => (i === index ? text : p)));
  }

  // "next" turns the page; on the last spread it adds two blank pages first.
  function next() {
    if (!pages) return;
    if (spread >= lastSpread) {
      // Saved even though blank, so this spread still exists on the next visit.
      unsaved.set(total, "");
      unsaved.set(total + 1, "");
      setPages([...pages, "", ""]);
    }
    setSpread(spread + 1);
  }

  const leftIndex = spread * 2;
  const entries = (pages ?? []).flatMap((text, index) => {
    const name = tocName(text);
    return name ? [{ name, index }] : [];
  });

  return (
    <div className="nb-page">
      <div className="nb-toolbar">
        <div className="nb-title-group">
          <h1 className="cal-title">notebook</h1>
          <span className="nb-aside">jot ur thoughts</span>
          {saveError && (
            <span className="nb-save-error" role="alert">
              couldn't save, will retry on your next edit
            </span>
          )}
        </div>
        <div className="nb-actions">
          <button
            className="cal-today-btn"
            aria-pressed={cheatSide !== null}
            title="ctrl+/"
            // Keeps the cursor in the editor while clicking.
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleCheatsheet}
          >
            cheatsheet
          </button>
        </div>
      </div>

      <div className="nb-spread">
        {!pages ? (
          <div className="iz-empty-state nb-status">
            <span className="iz-empty-text">{loadError ? "couldn't load your notebook, try refreshing" : "loading…"}</span>
          </div>
        ) : (
          // Keyed by page index so scroll position and undo history reset per page.
          [leftIndex, leftIndex + 1].map((index, side) =>
            side === cheatSide ? (
              <NotebookCheatsheet key="cheatsheet" onClose={() => setCheatSide(null)} />
            ) : (
              <Sheet
                key={index}
                index={index}
                text={pages[index] ?? ""}
                view={raw[side] ? "raw" : "rendered"}
                focusAt={focusTarget?.index === index ? focusTarget.position : null}
                onFocused={() => setFocusTarget(null)}
                onFocus={() => (editingRef.current = index)}
                onChange={(text) => editPage(index, text)}
                onBlur={save}
                onEdit={() => editSide(side as 0 | 1, index)}
              />
            ),
          )
        )}
      </div>

      {pages && (
        <>
          <div className="nb-pager">
            {/* Fixed-width slots keep the label centered when "prev" is hidden. */}
            <div className="nb-pager-slot nb-pager-slot--prev">
              {spread > 0 && (
                <button className="arrow-button left nb-arrow" onClick={() => goTo(spread - 1)}>
                  prev
                </button>
              )}
            </div>
            <span className="nb-pager-label">
              pages {leftIndex + 1}–{leftIndex + 2} of {total}
            </span>
            <div className="nb-pager-slot">
              <button className="arrow-button right nb-arrow" onClick={next}>
                {spread >= lastSpread ? "new pages" : "next"}
              </button>
            </div>
          </div>

          <div className="nb-toc">
            {tocOpen && (
              <div className="nb-toc-panel" id="nb-toc-panel">
                <span className="nb-toc-title">table of contents</span>
                {entries.map(({ name, index }) => (
                  <button key={index} className="nb-toc-row" onClick={() => goTo(Math.floor(index / 2))}>
                    <span className="nb-toc-name">{name}</span>
                    {/* Dot marks entries on the spread that's currently open. */}
                    {Math.floor(index / 2) === spread && <span className="iz-unread-dot" />}
                    <span className="nb-toc-num">p. {index + 1}</span>
                  </button>
                ))}
                {entries.length === 0 && (
                  <div className="nb-toc-empty">
                    <span className="iz-empty-text">nothing here yet</span>
                    <span>start a page with /tableOfContents and a name to add it here</span>
                  </div>
                )}
              </div>
            )}
            <button
              className="cal-today-btn nb-toc-btn"
              aria-expanded={tocOpen}
              aria-controls="nb-toc-panel"
              onClick={() => setTocOpen((v) => !v)}
            >
              {tocOpen ? "close" : "contents"}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export default NotebookPage;
