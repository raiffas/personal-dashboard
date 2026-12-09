import type { ReactNode } from "react";
import katex from "katex";

// Markdown column: what to type, and a hand-built preview of the result.
const MARKDOWN: [string, ReactNode][] = [
  ["# title\n## smaller", <strong>title</strong>],
  ["**bold**", <strong>bold</strong>],
  ["*italic*", <em>italic</em>],
  ["~~strike~~", <del>strike</del>],
  ["[name](url)", <u>name</u>],
  ["- item", "• item"],
  ["1. item", "1. item"],
  ["- [ ] task\n- [x] done", "☐ task ☑ done"],
  ["> quote", <span className="nb-cheat-quote">quote</span>],
  ["`code`", <code>code</code>],
  ["```\ncode block\n```", <code>code block</code>],
  ["---", "divider line"],
  ["| a | b |\n|---|---|\n| 1 | 2 |", "table"],
  ["\\$5", "$5 (not math)"],
  ["/tableOfContents name", "first line: lists page in contents"],
  [":::section Title\ntext\n:::", "collapsible (:::section+ starts closed)"],
];

// LaTeX column: the source is also what KaTeX typesets for the preview. A list
// is several separate commands, spaced apart only in the preview.
const LATEX: (string | string[])[] = [
  "x^{2}",
  "x_{i}",
  "\\frac{a}{b}",
  "\\sqrt{x}",
  "\\sum_{i=1}^{n} i",
  "\\int_0^1 x\\,dx",
  "\\lim_{x \\to 0}",
  ["\\alpha", "\\beta", "\\pi"],
  ["\\le", "\\ge", "\\ne"],
  ["\\times", "\\cdot", "\\pm"],
  ["\\infty", "\\to", "\\approx"],
  ["\\vec{v}", "\\hat{x}"],
  ["\\mathbf{E}", "\\mathbb{R}"],
  "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
  ["\\partial", "\\nabla"],
];

// Typesets one snippet. Safe as innerHTML: the input is the constant list above.
const typeset = (tex: string) => ({ __html: katex.renderToString(tex, { throwOnError: false }) });

type NotebookCheatsheetProps = {
  onClose: () => void;
};

// A read-only sheet that temporarily stands in for one notebook page.
function NotebookCheatsheet({ onClose }: NotebookCheatsheetProps) {
  return (
    <section className="nb-sheet nb-sheet--cheat" aria-label="cheatsheet">
      <div className="nb-cheat-header">
        <span className="nb-tag">cheatsheet</span>
        <button className="cal-close-btn" onClick={onClose} aria-label="close cheatsheet">
          ×
        </button>
      </div>
      <div className="nb-sheet-body">
        <p className="nb-cheat-hint">
          wrap latex in <code>$…$</code> to put it in a line, or <code>$$…$$</code> to center it
        </p>
        {/* One table, so markdown and latex sit side by side row by row. */}
        <table className="nb-cheat-table">
          <thead>
            <tr>
              <th>markdown</th>
              <th>looks like</th>
              <th className="nb-cheat-divide">latex</th>
              <th>looks like</th>
            </tr>
          </thead>
          <tbody>
            {MARKDOWN.map(([syntax, preview], i) => {
              const commands = [LATEX[i] ?? ""].flat();
              return (
                <tr key={syntax}>
                  <td>
                    <code>{syntax}</code>
                  </td>
                  <td>{preview}</td>
                  <td className="nb-cheat-divide">
                    <code>{commands.join(" ")}</code>
                  </td>
                  <td dangerouslySetInnerHTML={typeset(commands.join("\\quad "))} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="nb-page-num">esc or ctrl+/ to close</div>
    </section>
  );
}

export default NotebookCheatsheet;
