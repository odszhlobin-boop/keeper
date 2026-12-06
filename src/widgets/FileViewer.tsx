import { useEffect } from 'react';
import { downloadFile } from '../shared/api';
import { Button } from '../shared/ui';
import { PdfViewer } from './PdfViewer';

export interface ViewerFile {
  id: number;
  name: string;
  mime?: string | null;
  /** запрос, с которым файл открыли из поиска — вьюер перейдёт к совпадению */
  query?: string;
}

interface FileViewerProps {
  file: ViewerFile | null;
  onClose: () => void;
}

const INLINE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain'];

function baseUrl(): string {
  return `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/v1`;
}

function isPdf(file: ViewerFile): boolean {
  return file.mime === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function isInlineImage(file: ViewerFile): boolean {
  if (file.mime && INLINE_TYPES.includes(file.mime)) return true;
  return /\.(png|jpe?g|gif|webp|txt)$/i.test(file.name);
}

/**
 * Просмотр документов прямо в карточке.
 * PDF — собственный вьюер на pdf.js: во весь экран, без панели миниатюр.
 * Картинки — встроенные средства браузера, остальные форматы — скачивание.
 */
export function FileViewer({ file, onClose }: FileViewerProps) {
  useEffect(() => {
    if (!file) return undefined;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [file]);

  if (!file) return null;
  const src = `${baseUrl()}/files/${file.id}`;

  if (isPdf(file)) {
    return (
      <PdfViewer
        fileId={file.id}
        name={file.name}
        src={src}
        initialQuery={file.query}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="viewer-overlay" role="dialog" aria-modal="true" aria-label={file.name}>
      <div className="viewer">
        <div className="viewer__head">
          <div className="viewer__title" title={file.name}>{file.name}</div>
          <div className="viewer__actions">
            <Button size="s" onClick={() => downloadFile(file.id, file.name)}>Скачать</Button>
            <Button size="s" variant="primary" onClick={onClose}>Закрыть</Button>
          </div>
        </div>

        {isInlineImage(file) ? (
          /\.(txt)$/i.test(file.name) ? (
            <iframe className="viewer__frame" src={src} title={file.name} />
          ) : (
            <div className="viewer__image-wrap">
              <img className="viewer__image" src={src} alt={file.name} />
            </div>
          )
        ) : (
          <div className="viewer__fallback">
            <div className="empty__art" />
            <div className="empty__title">Предпросмотр недоступен</div>
            <div className="empty__text">
              Формат {file.name.split('.').pop()?.toUpperCase()} не открывается в браузере.
              Скачайте файл — он откроется в установленной программе.
            </div>
            <Button variant="primary" onClick={() => downloadFile(file.id, file.name)}>Скачать файл</Button>
          </div>
        )}
      </div>
    </div>
  );
}
