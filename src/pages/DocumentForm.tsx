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

/** Дата «база + N лет» в виде YYYY-MM-DD; база — дата введения, иначе сегодня. */
function isoYearsFrom(baseISO: string, years: number): string {
  const date = baseISO ? new Date(`${baseISO}T00:00:00`) : new Date();
  date.setFullYear(date.getFullYear() + years);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** «СТП 09110.20.818-12 Инструкция…pdf» → номер и название для отдельного документа. */
function splitFileName(fileName: string): { reg: string; name: string } {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim();
  const match = /^((?:СТП|ТКП|ГОСТ|ТП)\s+[\d.\-]+|Изменение\s*[N№]\s*\d+\s*к\s*СТП\s+[\d.\-]+|№\s*\d+(?:\s+от\s+[\d.]+)?)\s+(.+)$/i.exec(base);
  if (match && match[2]) {
    return { reg: match[1].trim(), name: match[2].trim() };
  }
  return { reg: '', name: base };
}

export function DocumentForm({ open, initial, onClose }: DocumentFormProps) {
  const { data: bundle } = useGetBundleQuery();
  const [createDocument, createState] = useCreateDocumentMutation();
  const [updateDocument, updateState] = useUpdateDocumentMutation();

  const [regNumber, setRegNumber] = useState('');
  const [title, setTitle] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [validUntil, setValidUntil] = useState('');
  // выбранная галочка «3 года» / «4 года»: срок считается от даты введения
  const [preset, setPreset] = useState<3 | 4 | null>(null);
  const [notes, setNotes] = useState('');
  // можно выбрать несколько файлов: каждый станет отдельным документом
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFiles([]);
    setRegNumber(initial?.regNumber || '');
    setTitle(initial?.title || '');
    setSectionId(initial?.section?.id ? String(initial.section.id) : '');
    
    setEffectiveDate(initial?.effectiveDate || '');
    setValidUntil(initial?.validUntil || '');
    setPreset(null);
    setNotes(initial?.notes || '');
  }, [open, initial]);

  // дата введения изменилась — пересчитываем срок по выбранной галочке
  useEffect(() => {
    if (!preset) return;
    setValidUntil(isoYearsFrom(effectiveDate, preset));
  }, [effectiveDate, preset]);

  const sections = flatten(bundle?.sections || []);
  const saving = createState.isLoading || updateState.isLoading;

  const submit = async () => {
    setError(null);
    if (!initial && files.length <= 1 && !title.trim()) return setError('Укажите наименование');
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
            sectionId: Number(sectionId),
            effectiveDate: effectiveDate || null,
            validUntil: validUntil || null,
            notes: notes || null,
            rowVersion: initial.rowVersion,
          },
        }).unwrap();
        toast('Документ сохранён', 'success');
      } else if (files.length > 1) {
        // несколько файлов — каждый отдельным документом, название из имени файла
        const failed: string[] = [];
        const remaining: File[] = [];
        let created = 0;
        for (const item of files) {
          const parsed = splitFileName(item.name);
          const form = new FormData();
          if (parsed.reg) form.append('regNumber', parsed.reg);
          form.append('title', parsed.name.slice(0, 500));
          form.append('sectionId', String(Number(sectionId)));
          if (effectiveDate) form.append('effectiveDate', effectiveDate);
          if (validUntil) form.append('validUntil', validUntil);
          if (notes) form.append('notes', notes);
          form.append('file', item);
          try {
            await createDocument(form).unwrap();
            created += 1;
          } catch {
            failed.push(item.name);
            remaining.push(item);
          }
        }
        if (failed.length) {
          // оставляем только не загруженные: повторное «Сохранить» не
          // создаст дубликаты успешно добавленных документов
          setFiles(remaining);
          setError(`Добавлено ${created} из ${files.length}. Не удалось: ${failed.join(', ')}`);
          return;
        }
        toast(`Добавлено документов: ${created}`, 'success');
      } else {
        const form = new FormData();
        // номер необязателен: без него карточка тоже заводится
        if (regNumber.trim()) form.append('regNumber', regNumber.trim());
        form.append('title', title.trim());
        form.append('sectionId', String(Number(sectionId)));

        if (effectiveDate) form.append('effectiveDate', effectiveDate);
        if (validUntil) form.append('validUntil', validUntil);
        if (notes) form.append('notes', notes);
        if (files[0]) form.append('file', files[0]);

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
          <Input
            id="doc-valid"
            type="date"
            value={validUntil}
            onChange={(event) => {
              setPreset(null);
              setValidUntil(event.target.value);
            }}
          />
          <div className="preset-row">
            {([3, 4] as const).map((years) => (
              <label key={years} className="preset-check">
                <input
                  type="checkbox"
                  checked={preset === years}
                  onChange={(event) => {
                    if (!event.target.checked) {
                      setPreset(null);
                      setValidUntil('');
                      return;
                    }
                    setPreset(years);
                    setValidUntil(isoYearsFrom(effectiveDate, years));
                  }}
                />
                {years} года
              </label>
            ))}
          </div>
        </Field>
      </div>

      {!initial ? (
        <Field
          label="Файлы документа"
          hint={files.length > 1
            ? `Выбрано ${files.length}: каждый станет отдельным документом, название — из имени файла`
            : 'PDF, DOCX, XLSX, сканы — до 50 МБ; можно выбрать несколько'}
        >
          <input
            className="input"
            type="file"
            multiple
            onChange={(event) => {
              const next = Array.from(event.target.files || []);
              setFiles(next);
              // один файл — подставляем его имя без расширения в «Наименование»
              if (next.length === 1) {
                const name = next[0].name.replace(/\.[^.]+$/, '').replace(/\s+/g, ' ').trim();
                if (name && !title.trim()) setTitle(name.slice(0, 500));
              }
            }}
          />
        </Field>
      ) : null}

      <Field label="Примечания" htmlFor="doc-notes">
        <Textarea id="doc-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
    </Modal>
  );
}
