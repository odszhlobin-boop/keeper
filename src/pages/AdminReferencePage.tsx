import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from '../app/admin';
import {
  useCreateSectionMutation, useCreateTagMutation, useDeleteSectionMutation, useDeleteTagMutation,
  useGetBundleQuery, useUpdateSectionMutation,
  type SectionNode,
} from '../shared/api';
import { Button, EmptyState, Field, Input, Select, Textarea, useConfirm } from '../shared/ui';
import { toast } from '../shared/lib';

function flatten(nodes: SectionNode[], out: SectionNode[] = []): SectionNode[] {
  for (const node of nodes) {
    out.push(node);
    flatten(node.children || [], out);
  }
  return out;
}

export function AdminReferencePage() {
  const { active } = useAdmin();
  const { data: bundle } = useGetBundleQuery();
  const [createSection, createState] = useCreateSectionMutation();
  const [updateSection, updateState] = useUpdateSectionMutation();
  const [deleteSection] = useDeleteSectionMutation();
  const [createTag] = useCreateTagMutation();
  const [deleteTag] = useDeleteTagMutation();
  const confirm = useConfirm();

  const sections = flatten(bundle?.sections || []);
  const [selected, setSelected] = useState<SectionNode | null>(null);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [color, setColor] = useState('');
  const [icon, setIcon] = useState('');
  const [description, setDescription] = useState('');
  const [isHidden, setIsHidden] = useState(false);
  const [isArchived, setIsArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(selected?.name || '');
    setParentId(selected?.parentId ? String(selected.parentId) : '');
    setColor(selected?.color || '');
    setIcon(selected?.icon || '');
    setDescription(selected?.description || '');
    setIsHidden(Boolean(selected?.isHidden));
    setIsArchived(Boolean(selected?.isArchived));
    setError(null);
  }, [selected]);

  if (!active) {
    return (
      <section className="content">
        <EmptyState
          title="Нужен режим администратора"
          description="Включите админ-режим кнопкой в шапке."
          action={<Link to="/"><Button>К документам</Button></Link>}
        />
      </section>
    );
  }

  const save = async () => {
    setError(null);
    try {
      if (selected) {
        await updateSection({
          id: selected.id,
          body: {
            name,
            parentId: parentId ? Number(parentId) : null,
            color: color || null,
            icon: icon || null,
            description: description || null,
            isHidden,
            isArchived,
          },
        }).unwrap();
        toast('Раздел сохранён', 'success');
      } else {
        await createSection({
          name,
          parentId: parentId ? Number(parentId) : null,
          color: color || null,
          icon: icon || null,
          description: description || null,
        }).unwrap();
        toast('Раздел создан', 'success');
        setName('');
        setDescription('');
      }
    } catch (saveError) {
      setError((saveError as { data?: { error?: string } })?.data?.error || 'Не удалось сохранить раздел');
    }
  };

  const remove = async () => {
    if (!selected) return;
    const ok = await confirm({
      title: 'Удалить раздел?',
      description: 'Удалить можно только пустой раздел без подразделов.',
      confirmLabel: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteSection(selected.id).unwrap();
      setSelected(null);
      toast('Раздел удалён', 'success');
    } catch (deleteError) {
      toast((deleteError as { data?: { error?: string } })?.data?.error || 'Не удалось удалить', 'error');
    }
  };

  return (
    <section className="content">
      <div className="page-head">
        <div>
          <h1 className="page-title">Справочники</h1>
          <p className="page-sub">Разделы картотеки и теги</p>
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <h2 className="panel__title">Разделы</h2>
          <div className="tree">
            <button
              type="button"
              className={`tree-node${selected === null ? ' tree-node--active' : ''}`}
              onClick={() => setSelected(null)}
            >
              <span className="tree-node__dot" /> Новый раздел
            </button>
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`tree-node${selected?.id === section.id ? ' tree-node--active' : ''}`}
                onClick={() => setSelected(section)}
                style={{ paddingLeft: 8 + (section.levelNo - 1) * 14 }}
              >
                <span className="tree-node__dot" style={{ borderColor: section.color || 'var(--muted)' }} />
                <span className="tree-node__name">{section.name}</span>
                {section.isHidden ? <span className="muted">· скрыт</span> : null}
                {section.isArchived ? <span className="muted">· архив</span> : null}
              </button>
            ))}
          </div>
        </div>

        <div className="panel">
          <h2 className="panel__title">{selected ? selected.name : 'Новый раздел'}</h2>
          {error ? <div className="notice notice--danger" style={{ marginBottom: 10 }}>{error}</div> : null}

          <Field label="Наименование">
            <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus={!selected} />
          </Field>

          <Field label="Родительский раздел">
            <Select value={parentId} onChange={(event) => setParentId(event.target.value)}>
              <option value="">— корневой —</option>
              {sections
                .filter((section) => section.id !== selected?.id)
                .map((section) => (
                  <option key={section.id} value={section.id}>
                    {'· '.repeat(Math.max(0, section.levelNo - 1))}{section.name}
                  </option>
                ))}
            </Select>
          </Field>

          <Field label="Цвет метки">
            <div className="color-grid">
              {(bundle?.sectionColors || []).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`color-swatch${color === value ? ' color-swatch--active' : ''}`}
                  style={{ background: value }}
                  aria-label={value}
                  onClick={() => setColor(value)}
                />
              ))}
              <button type="button" className="chip" onClick={() => setColor('')}>сбросить</button>
            </div>
          </Field>

          <Field label="Описание" hint="Показывается как подсказка в дереве">
            <Textarea value={description} maxLength={500} onChange={(event) => setDescription(event.target.value)} />
          </Field>

          {selected ? (
            <div style={{ display: 'flex', gap: 16, marginBottom: 12 }}>
              <label className="chip">
                <input type="checkbox" checked={isHidden} onChange={(event) => setIsHidden(event.target.checked)} />
                скрыт от читателей
              </label>
              <label className="chip">
                <input type="checkbox" checked={isArchived} onChange={(event) => setIsArchived(event.target.checked)} />
                архив (только чтение)
              </label>
            </div>
          ) : null}

          <div style={{ display: 'flex', gap: 8 }}>
            <Button
              variant="primary"
              loading={createState.isLoading || updateState.isLoading}
              onClick={() => void save()}
              disabled={!name.trim()}
            >
              {selected ? 'Сохранить' : 'Создать'}
            </Button>
            {selected ? <Button variant="danger" onClick={() => void remove()}>Удалить</Button> : null}
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <h2 className="panel__title">Теги</h2>
        <TagsPanel
          items={bundle?.tags || []}
          onAdd={async (value) => { await createTag({ name: value }).unwrap(); }}
          onDelete={async (id) => { await deleteTag(id).unwrap(); }}
        />
      </div>
    </section>
  );
}

function TagsPanel({ items, onAdd, onDelete }: {
  items: Array<{ id: number; name: string }>;
  onAdd: (value: string) => Promise<unknown>;
  onDelete: (id: number) => Promise<unknown>;
}) {
  const [value, setValue] = useState('');

  const add = async () => {
    const text = value.trim();
    if (!text) return;
    try {
      await onAdd(text);
      setValue('');
    } catch (error) {
      toast((error as { data?: { error?: string } })?.data?.error || 'Не удалось добавить', 'error');
    }
  };

  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, maxWidth: 420 }}>
        <Input
          placeholder="Новый тег"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') void add(); }}
        />
        <Button onClick={() => void add()}>Добавить</Button>
      </div>
      <div className="tag-list">
        {items.map((item) => (
          <span key={item.id} className="chip chip--static">
            {item.name}
            <button
              type="button"
              className="iconbtn"
              style={{ width: 16, height: 16 }}
              aria-label={`Удалить ${item.name}`}
              onClick={async () => {
                try {
                  await onDelete(item.id);
                } catch (error) {
                  toast((error as { data?: { error?: string } })?.data?.error || 'Не удалось удалить', 'error');
                }
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
    </>
  );
}
