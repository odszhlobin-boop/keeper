import { useEffect, useRef, useState } from 'react';
import type { SectionNode } from '../shared/api';
import { classNames } from '../shared/lib';

interface SectionTreeProps {
  nodes: SectionNode[];
  selectedId: number | null;
  isAdmin: boolean;
  onSelect: (node: SectionNode | null) => void;
}

/** Сколько раз повторить название в бегущей строке (как в референсе). */
const MARQUEE_REPEAT = 6;

/**
 * Название раздела: подпись и слой бегущей строки.
 * Строка включается только если название не влезает: короткие остаются статичными.
 * При наведении подпись гаснет, повторённое название едет вправо.
 */
function MarqueeName({ text }: { text: string }) {
  const labelRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);

  useEffect(() => {
    const element = labelRef.current;
    if (!element) return undefined;

    const measure = () => setOverflow(element.scrollWidth > element.clientWidth + 2);
    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);

  return (
    <span className={classNames('tree-node__name', { 'tree-node__name--overflow': overflow })} title={text}>
      <span className="tree-node__label" ref={labelRef}>{text}</span>
      {overflow ? (
        <span className="tree-node__marquee" aria-hidden="true">
          <span className="tree-node__marquee-inner">
            {Array.from({ length: MARQUEE_REPEAT }).map((_, index) => (
              <span key={index}>{text}</span>
            ))}
          </span>
        </span>
      ) : null}
    </span>
  );
}

export function SectionTree({ nodes, selectedId, isAdmin, onSelect }: SectionTreeProps) {
  const total = nodes.reduce((sum, node) => sum + countDocuments(node), 0);

  return (
    <aside className="sidebar">
      <div className="sidebar__title">Разделы</div>
      <div className="tree">
        <button
          type="button"
          className={classNames('tree-node', { 'tree-node--active': selectedId === null })}
          onClick={() => onSelect(null)}
        >
          <span className="tree-node__dot" style={{ background: 'var(--muted)' }} />
          <MarqueeName text="Все документы" />
          <span className="tree-node__count">{total}</span>
        </button>
        {nodes.map((node) => (
          <TreeNode
            key={node.id}
            node={node}
            level={0}
            selectedId={selectedId}
            isAdmin={isAdmin}
            onSelect={onSelect}
          />
        ))}
      </div>
    </aside>
  );
}

function countDocuments(node: SectionNode): number {
  const own = node.documentsCount || 0;
  return own + (node.children || []).reduce((sum, child) => sum + countDocuments(child), 0);
}

function TreeNode({ node, level, selectedId, isAdmin, onSelect }: {
  node: SectionNode;
  level: number;
  selectedId: number | null;
  isAdmin: boolean;
  onSelect: (node: SectionNode | null) => void;
}) {
  const [open, setOpen] = useState(level < 1);
  const hasChildren = (node.children || []).length > 0;

  return (
    <>
      <div className="tree-row">
        <button
          type="button"
          className="tree-node__toggle"
          aria-label={open ? 'Свернуть' : 'Развернуть'}
          onClick={() => setOpen((value) => !value)}
          disabled={!hasChildren}
        >
          {hasChildren ? (open ? '▾' : '▸') : '·'}
        </button>
        <button
          type="button"
          className={classNames('tree-node', {
            'tree-node--active': selectedId === node.id,
            'tree-node--hidden': isAdmin && node.isHidden,
            'tree-node--archived': node.isArchived,
          })}
          title={node.description || undefined}
          onClick={() => onSelect(node)}
        >
          <span className="tree-node__dot" style={{ background: node.color || 'var(--muted)' }} />
          <MarqueeName text={node.name} />
          <span className="tree-node__count">{node.documentsCount || 0}</span>
        </button>
      </div>
      {open && hasChildren ? (
        <div className="tree-children">
          {node.children.map((child) => (
            <TreeNode
              key={child.id}
              node={child}
              level={level + 1}
              selectedId={selectedId}
              isAdmin={isAdmin}
              onSelect={onSelect}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
