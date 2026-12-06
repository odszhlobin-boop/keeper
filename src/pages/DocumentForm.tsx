import { useEffect, useState } from 'react';
import {
  useCreateDocumentMutation, useGetBundleQuery,
  useUpdateDocumentMutation,
  type DocumentFull, type SectionNode,
} from '../shared/api';
import { Button, Field, Input, Modal, Select, Textarea } from '../shared/ui';
import { toast } from '../shared/lib';

interface DocumentFormProps {
  open: boolean;
  initial?: DocumentFull | null;
  onClose: () => void;
}

function flatten(nodes: SectionNode[], out: SectionNode[] = []): SectionNode[] {
  for (const node of nodes) {
    out.push(node);
    flatten(node.children || [], out);
  }
  return out;
}

export function DocumentForm({ open, initial, onClose }: DocumentFormProps) {
  const { data: bundle } = useGetBundleQuery();
  const [createDocument, createState] = useCreateDocumentMutation();
  const [updateDocument, updateState] = useUpdateDocumentMutation();

  const [regNumber, setRegNumber] = useState('');
  const [title, setTitle] = useState('');
  const [annotation, setAnnotation] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [keywords, setKeywords] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFile(null);
    setRegNumber(initial?.regNumber || '');
    setTitle(initial?.title || '');
    setAnnotation(initial?.annotation || '');
    setSectionId(initial?.section?.id ? String(initial.section.id) : '');
    
    setEffectiveDate(initial?.effectiveDate || '');
    setValidUntil(initial?.validUntil || '');
    setKeywords(initial?.keywords || '');
    setNotes(initial?.notes || '');
  }, [open, initial]);

  const sections = flatten(bundle?.sections || []);
  const saving = createState.isLoading || updateState.isLoading;

  const submit = async () => {
    setError(null);
    if (!title.trim()) return setError('Укажите наименование');
    if (!sectionId) return setError('Выберите раздел');
    if (effectiveDate && validUntil && validUntil < effectiveDate) {
      return setError('Срок действия не может быть раньше даты введения в действие');
    }

    try {
      if (initial) {
        await updateDocument({
          id: initial.id,
          body: {
            regNumber: regNumber.trim(),
            title: title.trim(),
            annotation: annotation || null,
            sectionId: Number(sectionId),
                  effectiveDate: effectiveDate || null,
            validUntil: validUntil || null,
            keywords: keywords || null,
            notes: notes || null,
            rowVersion: initial.rowVersion,
          },
        }).unwrap();
        toast('Документ сохранён', 'success');
      } else {
        const form = new FormData();
        // номер необязателен: без него карточка тоже заводится
        if (regNumber.trim()) form.append('regNumber', regNumber.trim());
        form.append('title', title.trim());
        if (annotation) form.append('annotation', annotation);
        form.append('sectionId', String(Number(sectionId)));
    
        if (effectiveDate) form.append('effectiveDate', effectiveDate);
        if (validUntil) form.append('validUntil', validUntil);
        if (keywords) form.append('keywords', keywords);
        if (notes) form.append('notes', notes);
        if (file) form.append('file', file);

        await createDocument(form).unwrap();
        toast('Документ добавлен в картотеку', 'success');
      }
      onClose();
    } catch (submitError) {
      const payload = (submitError as { data?: { error?: string } })?.data;
      setError(payload?.error || 'Не удалось сохранить документ');
    }
  };


  return (
    <Modal
      open={open}
      wide
      title={initial ? 'Редактировать документ' : 'Новый документ'}
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>Сохранить</Button>
        </>
      )}
    >
      {error ? <div className="notice notice--danger" style={{ marginBottom: 12 }}>{error}</div> : null}

      <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: '0 16px' }}>
        <Field label="Регистрационный номер" htmlFor="reg-number" hint="Можно не заполнять">
          <Input id="reg-number" value={regNumber} onChange={(event) => setRegNumber(event.target.value)} className="mono" autoFocus />
        </Field>
        <Field label="Раздел" htmlFor="doc-section">
          <Select id="doc-section" value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
            <option value="">— выберите —</option>
            {sections.map((section) => (
              <option key={section.id} value={section.id}>
                {'· '.repeat(Math.max(0, section.levelNo - 1))}{section.name}
              </option>
            ))}
          </Select>
        </Field>
        <div style={{ gridColumn: '1 / -1' }}>
          <Field label="Наименование" htmlFor="doc-title">
            <Input id="doc-title" value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
        </div>
        <Field label="Введён в действие" htmlFor="doc-effective">
          <Input id="doc-effective" type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} />
        </Field>
        <Field label="Действует до" htmlFor="doc-valid" hint="Пусто — бессрочный документ">
          <Input id="doc-valid" type="date" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} />
        </Field>
      </div>

      <Field label="Аннотация" htmlFor="doc-annotation">
        <Textarea id="doc-annotation" value={annotation} onChange={(event) => setAnnotation(event.target.value)} />
      </Field>
      <Field label="Ключевые слова" htmlFor="doc-keywords" hint="Через точку с запятой">
        <Input id="doc-keywords" value={keywords} onChange={(event) => setKeywords(event.target.value)} />
      </Field>

      {!initial ? (
        <Field label="Файл документа" hint="PDF, DOCX, XLSX, сканы — до 50 МБ">
          <input
            className="input"
            type="file"
            onChange={(event) => setFile(event.target.files?.[0] || null)}
          />
        </Field>
      ) : null}

      <Field label="Примечания" htmlFor="doc-notes">
        <Textarea id="doc-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
    </Modal>
  );
}
