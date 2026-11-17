import type { ReactNode } from 'react';
import {
  isValidDescriptionLinkHref,
  type ProductDescriptionDoc,
  type ProductDescriptionInlineNode,
  type ProductDescriptionMark,
  type ProductDescriptionNode,
} from '@shopnetic/contracts';

type AnyNode = ProductDescriptionNode | ProductDescriptionInlineNode;

const ALIGN = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
  justify: 'text-justify',
} as const;

function applyMark(mark: ProductDescriptionMark, child: ReactNode, key: number): ReactNode {
  switch (mark.type) {
    case 'bold':
      return <strong key={key}>{child}</strong>;
    case 'italic':
      return <em key={key}>{child}</em>;
    case 'strike':
      return <s key={key}>{child}</s>;
    case 'superscript':
      return <sup key={key}>{child}</sup>;
    case 'subscript':
      return <sub key={key}>{child}</sub>;
    case 'link': {
      // Already validated by the API; checked again because this is seller content.
      if (!isValidDescriptionLinkHref(mark.attrs.href)) return child;
      const external = !mark.attrs.href.startsWith('/');
      return (
        <a
          key={key}
          href={mark.attrs.href}
          className="text-primary underline underline-offset-2"
          {...(external ? { target: '_blank', rel: 'nofollow ugc noopener noreferrer' } : {})}
        >
          {child}
        </a>
      );
    }
  }
}

function renderNodes(nodes: readonly AnyNode[] | undefined): ReactNode[] {
  return (nodes ?? []).map((node, i) => renderNode(node, i));
}

function renderNode(node: AnyNode, key: number): ReactNode {
  switch (node.type) {
    case 'text':
      return (node.marks ?? []).reduce<ReactNode>(
        (child, mark, i) => applyMark(mark, child, i),
        node.text,
      );
    case 'hardBreak':
      return <br key={key} />;
    case 'paragraph':
      return (
        <p key={key} className={node.attrs?.textAlign ? ALIGN[node.attrs.textAlign] : undefined}>
          {renderNodes(node.content)}
        </p>
      );
    case 'heading': {
      // The section already has an h2 — seller h2/h3 become h3/h4.
      const Tag = node.attrs.level === 2 ? 'h3' : 'h4';
      return (
        <Tag key={key} className="font-semibold text-foreground">
          {renderNodes(node.content)}
        </Tag>
      );
    }
    case 'horizontalRule':
      return <hr key={key} />;
    case 'blockquote':
      return (
        <blockquote key={key} className="border-l-2 pl-3 italic">
          {renderNodes(node.content)}
        </blockquote>
      );
    case 'bulletList':
      return (
        <ul key={key} className="list-disc pl-5">
          {renderNodes(node.content)}
        </ul>
      );
    case 'orderedList':
      return (
        <ol key={key} className="list-decimal pl-5" start={node.attrs?.start}>
          {renderNodes(node.content)}
        </ol>
      );
    case 'listItem':
      return <li key={key}>{renderNodes(node.content)}</li>;
    case 'table':
      return (
        <div key={key} className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <tbody>{renderNodes(node.content)}</tbody>
          </table>
        </div>
      );
    case 'tableRow':
      return (
        <tr key={key} className="border-b">
          {renderNodes(node.content)}
        </tr>
      );
    case 'tableHeader':
    case 'tableCell': {
      const Cell = node.type === 'tableHeader' ? 'th' : 'td';
      return (
        <Cell
          key={key}
          colSpan={node.attrs?.colspan}
          rowSpan={node.attrs?.rowspan}
          className="px-2 py-1.5 align-top"
        >
          {renderNodes(node.content)}
        </Cell>
      );
    }
  }
}

/**
 * Seller rich text (TipTap doc) rendered as React elements — never as HTML, so
 * there is nothing to sanitize: unknown node types simply can't be expressed.
 */
export function RichText({ doc, className }: { doc: ProductDescriptionDoc; className?: string }) {
  return <div className={className}>{renderNodes(doc.content)}</div>;
}

/** Text of each paragraph/heading/cell, in order — for meta descriptions and JSON-LD. */
function blockTexts(nodes: readonly AnyNode[] | undefined, out: string[]): string[] {
  for (const node of nodes ?? []) {
    if (node.type === 'paragraph' || node.type === 'heading') {
      const text = (node.content ?? [])
        .map((n) => (n.type === 'text' ? n.text : ' '))
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (text) out.push(text);
    } else if ('content' in node) {
      blockTexts(node.content, out);
    }
  }
  return out;
}

/** Plain-text summary: blocks joined as sentences ("Soft cotton. Regular fit."). */
export function docToSummary(doc: ProductDescriptionDoc): string {
  return blockTexts(doc.content, [])
    .map((t) => (/[.!?…:]$/.test(t) ? t : `${t}.`))
    .join(' ');
}
