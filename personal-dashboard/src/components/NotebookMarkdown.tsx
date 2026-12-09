import { useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

// Matches fenced blocks and inline code. The capture group makes split() keep
// them, so they land at odd indexes and are left untouched.
const CODE_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/;

// Rewrites the LaTeX delimiters remark-math doesn't handle on its own:
// \[…\] and \(…\) become $-style, and each $$…$$ is joined onto one line
// (remark-math would otherwise drop text that shares a line with an opening $$).
function normalizeMath(src: string): string {
  return src
    .split(CODE_RE)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex) => `$$${tex}$$`)
            .replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex) => `$${tex}$`)
            .replace(/\$\$([\s\S]+?)\$\$/g, (_m, tex: string) => `$$${tex.replace(/\n[ \t>]*/g, " ")}$$`),
    )
    .join("");
}

// Minimal shape of the syntax-tree nodes the plugin below touches.
type MdNode = {
  type: string;
  children?: MdNode[];
  position?: { start: { offset?: number } };
  data?: { hProperties?: Record<string, unknown> };
};

// remark plugin: remark-math treats a one-line $$…$$ as inline math, so flag
// those nodes for rehype-katex to typeset in display mode.
function remarkDisplayMath() {
  return (tree: MdNode, file: { value: unknown }) => {
    const source = String(file.value);
    const visit = (node: MdNode) => {
      const offset = node.position?.start.offset;
      if (node.type === "inlineMath" && offset !== undefined && source.startsWith("$$", offset)) {
        node.data = { ...node.data, hProperties: { className: ["language-math", "math-display"] } };
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

// External links open in a new tab so a click doesn't leave the notebook;
// in-page anchors (footnotes) keep the default behavior.
const COMPONENTS: Components = {
  a: ({ node: _node, href, ...props }) =>
    href?.startsWith("#") ? (
      <a href={href} {...props} />
    ) : (
      <a href={href} target="_blank" rel="noopener noreferrer" {...props} />
    ),
};

// One piece of a page: plain markdown, or a collapsible section.
type Part =
  | { type: "md"; text: string }
  | { type: "section"; title: string; collapsed: boolean; body: string };

const SECTION_OPEN_RE = /^:::section(\+?)[ \t]+(.+?)\s*$/; // ":::section+ Title" starts collapsed
const SECTION_CLOSE_RE = /^:::\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;

// Splits a page into markdown and :::section parts in one pass. Fenced code is
// skipped so a literal ":::section" inside it stays code. Sections don't nest,
// and an unclosed one runs to the end of the page.
function splitSections(source: string): Part[] {
  const parts: Part[] = [];
  let buf: string[] = [];
  let open: { title: string; collapsed: boolean } | null = null;
  let inFence = false;

  // Moves the buffered lines into parts, as a section if one is open.
  const flush = () => {
    const text = buf.join("\n");
    if (open) parts.push({ type: "section", ...open, body: text });
    else if (text.trim()) parts.push({ type: "md", text });
    buf = [];
    open = null;
  };

  for (const line of source.split("\n")) {
    if (FENCE_RE.test(line)) inFence = !inFence;
    const start: RegExpExecArray | null = !inFence && !open ? SECTION_OPEN_RE.exec(line) : null;
    if (start) {
      flush();
      open = { title: start[2] ?? "",collapsed: start[1] === "+" };
    } else if (!inFence && open && SECTION_CLOSE_RE.test(line)) {
      flush();
    } else {
      buf.push(line);
    }
  }
  flush();
  return parts;
}

// Shared renderer for one chunk of markdown + LaTeX.
function Md({ text, idPrefix }: { text: string; idPrefix: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkMath, remarkDisplayMath]}
      rehypePlugins={[rehypeKatex]}
      remarkRehypeOptions={{ clobberPrefix: idPrefix }}
      components={COMPONENTS}
    >
      {normalizeMath(text)}
    </Markdown>
  );
}

type SectionProps = { title: string; collapsed: boolean; body: string; idPrefix: string };

// A native <details> whose body is only parsed once it has been opened, so
// collapsed sections cost almost nothing on big pages.
function Section({ title, collapsed, body, idPrefix }: SectionProps) {
  const [opened, setOpened] = useState(!collapsed);
  return (
    <details
      className="nb-section"
      open={!collapsed}
      onToggle={(e) => e.currentTarget.open && setOpened(true)}
    >
      {/* Stop the double-click so toggling doesn't also switch the page to edit mode. */}
      <summary onDoubleClick={(e) => e.stopPropagation()}>{title}</summary>
      <div className="nb-section-body">{opened && <Md text={body} idPrefix={idPrefix} />}</div>
    </details>
  );
}

type NotebookMarkdownProps = {
  source: string;
  // Keeps footnote ids unique between the two pages on screen.
  idPrefix: string;
};

// Renders one page of markdown + LaTeX. Raw HTML in a note is not rendered
// (react-markdown's default), so no sanitizer is needed.
function NotebookMarkdown({ source, idPrefix }: NotebookMarkdownProps) {
  // Re-split only when the page text changes.
  const parts = useMemo(() => splitSections(source), [source]);
  return (
    <>
      {parts.map((part, i) =>
        part.type === "md" ? (
          <Md key={i} text={part.text} idPrefix={`${idPrefix}${i}-`} />
        ) : (
          <Section key={i} {...part} idPrefix={`${idPrefix}${i}-`} />
        ),
      )}
    </>
  );
}

export default NotebookMarkdown;
