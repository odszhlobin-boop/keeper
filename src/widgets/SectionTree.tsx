import { useState } from 'react';
import type { SectionNode } from '../shared/api';
import { classNames } from '../shared/lib';

interface SectionTreeProps {
  nodes: SectionNode[];
  selectedId: number | null;
  isAdmin: boolean;
  onSelect: (node: SectionNode | null) => void;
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
          <span className="tree-node__dot" style={{ borderColor: 'var(--muted)' }} />
          <span>Все документы</span>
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
          <span className="tree-node__dot" style={{ borderColor: node.color || 'var(--muted)' }} />
          <span className="tree-node__name">{node.name}</span>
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
