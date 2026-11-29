import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { downloadFile } from '../shared/api';
import { Button } from '../shared/ui';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfViewerProps {
  fileId: number;
  name: string;
  src: string;
  onClose: () => void;
}

/**
 * Кэш открытых документов: повторное открытие того же файла не перекачивает
 * его и не разбирает заново. Храним последние три — крупные сканы тяжёлые.
 */
const documentCache = new Map<string, pdfjs.PDFDocumentLoadingTask>();
const CACHE_LIMIT = 3;

function loadDocument(src: string): Promise<pdfjs.PDFDocumentProxy> {
  const cached = documentCache.get(src);
  if (cached) return cached.promise;

  const task = pdfjs.getDocument({ url: src, withCredentials: false });
  documentCache.set(src, task);

  if (documentCache.size > CACHE_LIMIT) {
    const oldestKey = documentCache.keys().next().value;
    if (oldestKey && oldestKey !== src) {
      const evicted = documentCache.get(oldestKey);
      documentCache.delete(oldestKey);
      evicted?.destroy().catch(() => {});
    }
  }
  return task.promise;
}

/**
 * Собственный просмотрщик PDF на pdf.js.
 * Панели миниатюр нет по замыслу: только страницы, масштаб и счётчик.
 * Нативные вьюеры браузера не позволяют управлять боковой панелью.
 */
export function PdfViewer({ fileId, name, src, onClose }: PdfViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const docRef = useRef<pdfjs.PDFDocumentProxy | null>(null);

  // Отрисовка строго последовательная: pdf.js нельзя запускать на одном холсте
  // дважды одновременно — второй проход накладывает свою матрицу на незакрытый
  // первый и страница выходит перевёрнутой.
  const taskRef = useRef<pdfjs.RenderTask | null>(null);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const fitWidthRef = useRef(0);

  const [pageCount, setPageCount] = useState(0);
  const [pageNo, setPageNo] = useState(1);
  // по умолчанию открываем в 140 %: текст читается без «подгонки по ширине»
  const [zoom, setZoom] = useState(1.4);
  const [fit, setFit] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');

  const viewRef = useRef({ pageNo, zoom, fit });
  viewRef.current = { pageNo, zoom, fit };

  // --- загрузка документа
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setPageNo(1);

    loadDocument(src)
      .then((document) => {
        if (cancelled) return; // документом владеет кэш — не уничтожаем
        docRef.current = document;
        setPageCount(document.numPages);
        setStatus('ready');
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setErrorText(error.message || 'не удалось открыть файл');
        setStatus('error');
      });

    return () => {
      cancelled = true;
      taskRef.current?.cancel();
      taskRef.current = null;
      // документ остаётся в кэше: повторное открытие не качает файл заново
      docRef.current = null;
    };
  }, [src]);

  // --- одна отрисовка текущей страницы
  const draw = useCallback(async () => {
    const document = docRef.current;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!document || !canvas || !container) return;

    const view = viewRef.current;
    const page = await document.getPage(view.pageNo);
    const base = page.getViewport({ scale: 1 });
    const available = Math.max(320, container.clientWidth - 32);
    const scale = view.fit ? available / base.width : view.zoom;
    fitWidthRef.current = available;

    // Плотность пикселей учитываем масштабом страницы: pdf.js сам управляет
    // матрицей контекста и сбрасывает её при старте отрисовки.
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: scale * ratio });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
    canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;

    const context = canvas.getContext('2d');
    if (!context) return;

    const previous = taskRef.current;
    if (previous) {
      previous.cancel();
      try {
        await previous.promise;
      } catch {
        // отменённый проход не считается ошибкой
      }
    }

    const task = page.render({ canvas, canvasContext: context, viewport });
    taskRef.current = task;
    try {
      await task.promise;
    } catch (error) {
      if ((error as { name?: string }).name !== 'RenderingCancelledException') throw error;
    } finally {
      if (taskRef.current === task) taskRef.current = null;
    }
  }, []);

  // --- очередь: пока идёт отрисовка, новые запросы схлопываются в один
  const schedule = useCallback(() => {
    if (busyRef.current) {
      dirtyRef.current = true;
      return;
    }
    busyRef.current = true;
    void (async () => {
      try {
        do {
          dirtyRef.current = false;
          await draw();
        } while (dirtyRef.current);
      } catch (error) {
        setErrorText((error as Error).message || 'не удалось отрисовать страницу');
        setStatus('error');
      } finally {
        busyRef.current = false;
      }
    })();
  }, [draw]);

  useEffect(() => {
    if (status !== 'ready') return;
    schedule();
  }, [status, pageNo, zoom, fit, schedule]);

  // --- перерисовка при изменении размера окна (режим «по ширине»)
  useEffect(() => {
    if (status !== 'ready' || !fit) return;
    const observer = new ResizeObserver(() => {
      const container = containerRef.current;
      if (!container) return;
      // холст сам меняет размер — реагируем только на реальное изменение ширины
      if (Math.abs(container.clientWidth - 32 - fitWidthRef.current) < 2) return;
      schedule();
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [status, fit, schedule]);

  // --- клавиатура
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        setPageNo((current) => Math.min(pageCount || 1, current + 1));
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        setPageNo((current) => Math.max(1, current - 1));
      }
      if (event.key === '+' || event.key === '=') {
        setFit(false);
        setZoom((current) => Math.min(4, current + 0.2));
      }
      if (event.key === '-') {
        setFit(false);
        setZoom((current) => Math.max(0.3, current - 0.2));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, pageCount]);

  return (
    <div className="viewer-overlay" role="dialog" aria-modal="true" aria-label={name}>
      <div className="viewer">
        <div className="viewer__head">
          <div className="viewer__title" title={name}>{name}</div>
          <div className="viewer__actions">
            <Button size="s" variant="subtle" onClick={() => window.open(src, '_blank', 'noopener')}>
              В новой вкладке
            </Button>
            <Button size="s" onClick={() => downloadFile(fileId, name)}>Скачать</Button>
            <Button size="s" variant="primary" onClick={onClose}>Закрыть</Button>
          </div>
        </div>

        <div className="viewer__bar">
          <div className="viewer__group">
            <button
              type="button"
              className="iconbtn"
              aria-label="Предыдущая страница"
              disabled={pageNo <= 1}
              onClick={() => setPageNo((current) => Math.max(1, current - 1))}
            >
              ‹
            </button>
            <span className="viewer__counter">
              {pageNo} / {pageCount || '—'}
            </span>
            <button
              type="button"
              className="iconbtn"
              aria-label="Следующая страница"
              disabled={pageNo >= pageCount}
              onClick={() => setPageNo((current) => Math.min(pageCount, current + 1))}
            >
              ›
            </button>
          </div>

          <div className="viewer__group">
            <button
              type="button"
              className="iconbtn"
              aria-label="Уменьшить"
              onClick={() => { setFit(false); setZoom((current) => Math.max(0.3, current - 0.2)); }}
            >
              −
            </button>
            <span className="viewer__zoom">{fit ? 'по ширине' : `${Math.round(zoom * 100)}%`}</span>
            <button
              type="button"
              className="iconbtn"
              aria-label="Увеличить"
              onClick={() => { setFit(false); setZoom((current) => Math.min(4, current + 0.2)); }}
            >
              +
            </button>
            <button
              type="button"
              className={`chip${fit ? ' chip--active' : ''}`}
              onClick={() => setFit(true)}
            >
              По ширине
            </button>
          </div>
        </div>

        <div className="viewer__canvas" ref={containerRef}>
          {status === 'loading' ? <div className="viewer__hint">Открываю документ…</div> : null}
          {status === 'error' ? (
            <div className="viewer__hint">
              Не удалось показать документ: {errorText}
              <div style={{ marginTop: 12 }}>
                <Button onClick={() => downloadFile(fileId, name)}>Скачать файл</Button>
              </div>
            </div>
          ) : null}
          <canvas
            ref={canvasRef}
            className="viewer__page"
            style={{ display: status === 'ready' ? 'block' : 'none' }}
          />
        </div>
      </div>
    </div>
  );
}
