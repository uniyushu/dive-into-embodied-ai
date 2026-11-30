import React, {createElement} from 'react';
import type {ReactNode} from 'react';
import {unified} from 'unified';
import remarkDirective from 'remark-directive';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';

type MarkdownNode = {
  type: string;
  children?: MarkdownNode[];
  value?: string;
  depth?: number;
  ordered?: boolean;
  start?: number | null;
  name?: string | null;
};

const markdown = unified().use(remarkParse).use(remarkFrontmatter).use(remarkDirective).use(remarkGfm).use(remarkMath);
const mdx = markdown().use(remarkMdx);
const heading = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const omittedJsx = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'button', 'video', 'audio']);
const safeJsx = new Set(['details', 'summary', 'aside', 'p', 'blockquote', 'figcaption', 'strong', 'em', 'small', 'code']);

function render(node: MarkdownNode, key: string): ReactNode {
  const children = () => node.children?.map((child, index) => render(child, `${key}.${index}`));
  switch (node.type) {
    case 'root': return children();
    case 'text': return node.value;
    case 'heading': {
      const tag = `h${node.depth}`;
      if (!heading.has(tag)) return null;
      const pieces = node.children ?? [];
      const last = pieces.at(-1);
      const anchor = last?.type === 'text' ? last.value?.match(/\s*\{#([^{}\s]+)\}\s*$/) : undefined;
      if (!anchor) return createElement(tag, {key}, children());
      return createElement(tag, {key, id: anchor[1]},
        pieces.slice(0, -1).map((child, index) => render(child, `${key}.${index}`)), last?.value?.slice(0, anchor.index));
    }
    case 'paragraph': return <p key={key}>{children()}</p>;
    case 'strong': return <strong key={key}>{children()}</strong>;
    case 'emphasis': return <em key={key}>{children()}</em>;
    case 'delete': return <del key={key}>{children()}</del>;
    case 'blockquote': return <blockquote key={key}>{children()}</blockquote>;
    case 'containerDirective': return <aside key={key}>{children()}</aside>;
    case 'textDirective':
    case 'leafDirective': return <React.Fragment key={key}>{children()}</React.Fragment>;
    case 'link':
    case 'linkReference': return <React.Fragment key={key}>{children()}</React.Fragment>;
    case 'list': return node.ordered
      ? <ol key={key} start={node.start ?? undefined}>{children()}</ol>
      : <ul key={key}>{children()}</ul>;
    case 'listItem': return <li key={key}>{children()}</li>;
    case 'inlineCode': return <code key={key}>{node.value}</code>;
    case 'code': return <pre key={key}><code>{node.value}</code></pre>;
    case 'inlineMath': return <code key={key} data-markdown-math="">{node.value}</code>;
    case 'math': return <pre key={key} data-reader-display-math><code>{node.value}</code></pre>;
    case 'break': return <br key={key} />;
    case 'thematicBreak': return <hr key={key} />;
    case 'table': {
      const [head, ...rows] = node.children ?? [];
      return <table key={key}>
        {head && <thead><tr>{head.children?.map((cell, index) => <th key={index}>{cell.children?.map((child, part) => render(child, `${key}.head.${index}.${part}`))}</th>)}</tr></thead>}
        <tbody>{rows.map((row, index) => render(row, `${key}.${index}`))}</tbody>
      </table>;
    }
    case 'tableRow': return <tr key={key}>{children()}</tr>;
    case 'tableCell': return <td key={key}>{children()}</td>;
    case 'mdxJsxFlowElement':
    case 'mdxJsxTextElement': {
      if (node.name && omittedJsx.has(node.name.toLowerCase())) return null;
      if (node.name && safeJsx.has(node.name)) return createElement(node.name, {key}, children());
      return <React.Fragment key={key}>{children()}</React.Fragment>;
    }
    default: return null;
  }
}

function spokenText(node: MarkdownNode): string {
  if (node.type === 'text') return node.value ?? '';
  return node.children?.map(spokenText).join(' ') ?? '';
}

function languageOf(document: MarkdownNode) {
  const frontmatter = document.children?.find(node => node.type === 'yaml')?.value;
  const declared = frontmatter?.match(/^lang:\s*["']?([\w-]+)/m)?.[1];
  if (declared) {
    try { return Intl.getCanonicalLocales(declared)[0]; } catch { /* Use the prose to choose a voice. */ }
  }
  const sample = spokenText(document).slice(0, 3000);
  const han = sample.match(/\p{Script=Han}/gu)?.length ?? 0;
  const latin = sample.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return han >= latin / 4 ? 'zh-Hans' : 'en';
}

function prepareSource(source: string) {
  let fence = '';
  let hasMdx = false;
  const imports = new Set<number>();
  const lines = source.split('\n').map((line, index) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      return line;
    }
    if (fence) return line;
    if (/^ {0,3}import\s+(?:["']|.+\sfrom\s+["'])/.test(line)) imports.add(index);
    if (/^ {0,3}<[A-Z][\w.]*[\s/>]/.test(line)) hasMdx = true;
    const legacy = line.match(/^( {0,3}:{3,}(?:note|tip|info|warning|danger|caution|important))[ \t]+(.+?)\s*$/);
    if (legacy) return `${legacy[1]}[${legacy[2].replaceAll(']', '\\]')}]`;
    if (/^ {0,3}#{1,6}\s/.test(line)) return line.replace(/ (\{#[^{}\s]+\})\s*$/, ' \\$1');
    return line;
  });
  return {lines, imports, hasMdx: hasMdx || imports.size > 0};
}

export function parseLocalDocument(source: string, path: string) {
  const {lines, imports, hasMdx} = prepareSource(source);
  const isMdx = /\.mdx$/i.test(path);
  let tree: MarkdownNode | undefined;
  if (isMdx || hasMdx) {
    try {
      tree = mdx.parse(lines.join('\n')) as MarkdownNode;
    } catch (error) {
      if (isMdx) throw error;
    }
  }
  tree ??= markdown.parse(lines.map((line, index) => imports.has(index) ? '' : line).join('\n')) as MarkdownNode;
  return {language: languageOf(tree), content: render(tree, 'body')};
}
