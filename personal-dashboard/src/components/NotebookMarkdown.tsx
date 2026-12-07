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

type NotebookMarkdownProps = {
  source: string;
  // Keeps footnote ids unique between the two pages on screen.
  idPrefix: string;
};

// Renders one page of markdown + LaTeX. Raw HTML in a note is not rendered
// (react-markdown's default), so no sanitizer is needed.
function NotebookMarkdown({ source, idPrefix }: NotebookMarkdownProps) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkMath, remarkDisplayMath]}
      rehypePlugins={[rehypeKatex]}
      remarkRehypeOptions={{ clobberPrefix: idPrefix }}
      components={COMPONENTS}
    >
      {normalizeMath(source)}
    </Markdown>
  );
}

export default NotebookMarkdown;
