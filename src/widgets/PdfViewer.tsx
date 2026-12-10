import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { downloadFile, useFindInFileQuery } from '../shared/api';
import { Button } from '../shared/ui';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfViewerProps {
  fileId: number;
  name: string;
  src: string;
  /** запрос, с которым документ открыли из поиска: сразу переходим к совпадению */
  initialQuery?: string;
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

  const task = pdfjs.getDocument({
    url: src,
    withCredentials: false,
    // стандартные шрифты (Helvetica/Times) лежат локально: без них pdf.js
    // подставляет системный шрифт с другими метриками — текст «прыгает»
    standardFontDataUrl: `${import.meta.env.BASE_URL}standard_fonts/`,
    // декодеры JPEG2000/JBIG2 для сканов: без них страницы остаются белыми
    wasmUrl: `${import.meta.env.BASE_URL}wasm/`,
  });
  documentCache.set(src, task);
  // неудачная загрузка не должна застревать в кэше: иначе повторное
  // открытие файла снова показывает старую ошибку
  task.promise.catch(() => {
    if (documentCache.get(src) === task) documentCache.delete(src);
  });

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

/** Человекочитаемое объяснение, почему PDF не открылся. */
function explainLoadError(raw: string): string {
  if (/\(404\)|Unexpected server response \(404\)/i.test(raw)) {
    return 'файла нет на сервере. Так бывает после переноса базы (.fbk) на другой компьютер: '
      + 'в базе запись есть, а сам файл лежит в папке файлов прежнего сервера. '
      + 'Скопируйте папку файлов целиком (по умолчанию C:\\KEEPER\\files) или загрузите файл в карточку заново.';
  }
  if (/\(40[13]\)/i.test(raw)) return 'нет доступа к файлу. Попробуйте обновить страницу.';
  if (/password/i.test(raw)) return 'файл защищён паролем.';
  return raw || 'не удалось открыть файл';
}

/** Отступ между листами, px — должен совпадать с gap в CSS. */
const PAGE_GAP = 12;
/** Запас сверху и снизу, в пределах которого страницы уже отрисованы. */
const RENDER_MARGIN = 1200;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 4;

/**
 * Просмотрщик PDF на pdf.js: весь документ подряд, как в обычном вьюере.
 * Панели миниатюр нет по замыслу. Страницы рисуются по мере прокрутки,
 * далёкие — освобождаются, чтобы 600-страничный файл не съел память.
 */
export function PdfViewer({ fileId, name, src, initialQuery, onClose }: PdfViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [pageCount, setPageCount] = useState(0);
  const [pageNo, setPageNo] = useState(1);
  // по умолчанию открываем в 140 %: текст читается без «подгонки по ширине»
  const [zoom, setZoom] = useState(1.4);
  const [fit, setFit] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorText, setErrorText] = useState('');
  const [pages, setPages] = useState<Array<{ w: number; h: number }>>([]);

  // поиск по документу: тот же, что открыл его из реестра, или введённый здесь
  const [searchTerm, setSearchTerm] = useState(initialQuery || '');
  const [searchFor, setSearchFor] = useState((initialQuery || '').trim());
  const [activeMatch, setActiveMatch] = useState(0);
  const { data: found, isFetching: searching } = useFindInFileQuery(
    { id: fileId, q: searchFor },
    { skip: searchFor.trim().length < 2 }
  );
  const matches = found?.matches || [];
  const matchesRef = useRef(matches);
  matchesRef.current = matches;
  const activeMatchRef = useRef(activeMatch);
  activeMatchRef.current = activeMatch;

  // базовые размеры страниц (масштаб 1:1) и текущий масштаб
  const baseRef = useRef({ w: 0, h: 0 });
  const baseSizesRef = useRef<Map<number, { w: number; h: number }>>(new Map());
  const metricsRef = useRef({ scale: 1.4, ratio: 1 });

  const sheetRefs = useRef<Array<HTMLDivElement | null>>([]);
  const renderedRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const tasksRef = useRef<Map<number, pdfjs.RenderTask>>(new Map());
  const queueRef = useRef<number[]>([]);
  const pumpingRef = useRef(false);
  const recordsRef = useRef<Array<{ w: number; h: number }>>([]);
  const offsetsRef = useRef<number[]>([]);

  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const countRef = useRef(pageCount);
  countRef.current = pageCount;
  const zoomRef = useRef({ zoom, fit });
  zoomRef.current = { zoom, fit };

  // ------------------------------------------------------------ загрузка файла

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setPageNo(1);
    setPages([]);
    renderedRef.current.forEach((canvas) => canvas.remove());
    clearTextLayers();
    renderedRef.current.clear();

    loadDocument(src)
      .then(async (document) => {
        if (cancelled) return; // документом владеет кэш — не уничтожаем
        docRef.current = document;
        const first = await document.getPage(1);
        const base = first.getViewport({ scale: 1 });
        baseRef.current = { w: base.width, h: base.height };
        setPageCount(document.numPages);
        setStatus('ready');
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setErrorText(explainLoadError(error.message || ''));
        setStatus('error');
      });

    return () => {
      cancelled = true;
      tasksRef.current.forEach((task) => task.cancel());
      tasksRef.current.clear();
      queueRef.current = [];
      // документ остаётся в кэше: повторное открытие не качает файл заново
      docRef.current = null;
    };
  }, [src]);

  // ------------------------------------------------------------ масштаб и раскладка

  const relayout = useCallback((keepPage: number) => {
    const container = scrollRef.current;
    if (!container || !baseRef.current.w) return;

    const available = Math.max(320, container.clientWidth - 48);
    const scale = zoomRef.current.fit ? available / baseRef.current.w : zoomRef.current.zoom;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    metricsRef.current = { scale, ratio };

    // старые холсты не годятся при новом масштабе — освобождаем
    tasksRef.current.forEach((task) => task.cancel());
    tasksRef.current.clear();
    renderedRef.current.forEach((canvas) => canvas.remove());
    clearTextLayers();
    renderedRef.current.clear();
    queueRef.current = [];

    const total = countRef.current;
    const next: Array<{ w: number; h: number }> = [];
    for (let index = 0; index < total; index += 1) {
      const base = baseSizesRef.current.get(index) || baseRef.current;
      next.push({ w: Math.floor(base.w * scale), h: Math.floor(base.h * scale) });
    }
    recordsRef.current = next;
    setPages(next);

    // возвращаемся к той же странице: считаем смещение в новой раскладке
    let target = 0;
    for (let index = 0; index < Math.min(keepPage - 1, next.length); index += 1) {
      target += next[index].h + PAGE_GAP;
    }
    window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = target;
    });
  }, []);

  useEffect(() => {
    if (status !== 'ready') return;
    relayout(pageNo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, fit, zoom, pageCount]);

  // ------------------------------------------------------------ отрисовка страниц

  /**
   * Текстовый слой поверх холста: pdf.js раскладывает невидимые span'ы по
   * странице. Благодаря нему текст можно выделять и искать браузерным Ctrl+F.
   */
  const renderTextLayer = useCallback(async (
    index: number,
    page: pdfjs.PDFPageProxy,
    sheet: HTMLDivElement
  ) => {
    if (sheet.querySelector('.textLayer')) return;
    try {
      const { scale } = metricsRef.current;
      const viewport = page.getViewport({ scale });
      const container = document.createElement('div');
      container.className = 'textLayer';
      sheet.appendChild(container);
      const layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport,
      });
      await layer.render();
    } catch (error) {
      console.warn('[pdf] текстовый слой не отрисован:', error);
    }
  }, []);

  const clearTextLayers = useCallback(() => {
    sheetRefs.current.forEach((sheet) => {
      sheet?.querySelectorAll('.textLayer').forEach((element) => element.remove());
    });
  }, []);

  const renderPage = useCallback(async (index: number) => {
    const pdf = docRef.current;
    const sheet = sheetRefs.current[index];
    if (!pdf || !sheet || renderedRef.current.has(index)) return;

    const page = await pdf.getPage(index + 1);
    if (!sheetRefs.current[index]) return;

    const base = page.getViewport({ scale: 1 });
    const { scale, ratio } = metricsRef.current;
    const viewport = page.getViewport({ scale: scale * ratio });

    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / ratio)}px`;
    canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
    canvas.style.display = 'block';

    const context = canvas.getContext('2d');
    if (!context) return;

    const task = page.render({ canvas, canvasContext: context, viewport });
    tasksRef.current.set(index, task);
    try {
      await task.promise;
    } catch (error) {
      if ((error as { name?: string }).name !== 'RenderingCancelledException') {
        console.warn('[pdf] страница не отрисована:', error);
      }
      return;
    } finally {
      tasksRef.current.delete(index);
    }

    if (!sheetRefs.current[index]) return;
    sheet.appendChild(canvas);
    renderedRef.current.set(index, canvas);

    // текстовый слой: по нему можно выделять текст и искать браузерным Ctrl+F
    await renderTextLayer(index, page, sheet);

    // если это страница текущего совпадения — подсветить вхождения
    const activePage = matchesRef.current[activeMatchRef.current]?.page;
    if (activePage === index + 1) {
      void highlightRef.current(index + 1);
    }

    // размеры страниц изредка отличаются от первой — поправим плейсхолдер
    if (Math.abs(base.width * scale - sheet.clientWidth) > 1) {
      baseSizesRef.current.set(index, { w: base.width, h: base.height });
      setPages((prev) => {
        if (!prev[index]) return prev;
        const next = prev.slice();
        next[index] = { w: Math.floor(base.width * scale), h: Math.floor(base.height * scale) };
        recordsRef.current = next;
        return next;
      });
    }
  }, []);

  /** Очередь: pdf.js рендерит последовательно, лишние запросы схлопываем. */
  const pump = useCallback(() => {
    if (pumpingRef.current) return;
    pumpingRef.current = true;
    void (async () => {
      while (queueRef.current.length > 0) {
        const index = queueRef.current.shift() as number;
        if (renderedRef.current.has(index)) continue;
        try {
          await renderPage(index);
        } catch (error) {
          console.warn('[pdf] ошибка отрисовки:', error);
        }
      }
      pumpingRef.current = false;
    })();
  }, [renderPage]);

  const recalcOffsets = useCallback(() => {
    const records = recordsRef.current;
    const offsets: number[] = [];
    let y = 0;
    for (let index = 0; index < records.length; index += 1) {
      offsets.push(y);
      y += records[index].h + PAGE_GAP;
    }
    offsetsRef.current = offsets;
  }, []);

  const updateVisible = useCallback(() => {
    const container = scrollRef.current;
    if (!container || recordsRef.current.length === 0) return;

    recalcOffsets();
    const offsets = offsetsRef.current;
    const records = recordsRef.current;
    const top = container.scrollTop - RENDER_MARGIN;
    const bottom = container.scrollTop + container.clientHeight + RENDER_MARGIN;

    let start = 0;
    while (start < records.length && offsets[start] + records[start].h < top) start += 1;
    let end = start;
    while (end < records.length && offsets[end] < bottom) end += 1;

    for (let index = start; index < end; index += 1) {
      if (!renderedRef.current.has(index)) queueRef.current.push(index);
    }
    pump();

    // освобождаем страницы, ушедшие далеко за пределы экрана
    renderedRef.current.forEach((canvas, index) => {
      if (index < start - 1 || index > end) {
        canvas.remove();
        renderedRef.current.delete(index);
        // подсветка больше не нужна — страница ушла из памяти
        sheetRefs.current[index]?.querySelectorAll('.viewer__hl').forEach((element) => element.remove());
        sheetRefs.current[index]?.querySelectorAll('.textLayer').forEach((element) => element.remove());
      }
    });

    // текущая страница — та, что занимает верхнюю часть окна
    const current = container.scrollTop + container.clientHeight * 0.3;
    let page = 1;
    for (let index = 0; index < offsets.length; index += 1) {
      if (offsets[index] <= current) page = index + 1;
      else break;
    }
    setPageNo((prev) => (prev === page ? prev : page));
  }, [pump, recalcOffsets]);

  // прокрутка: обновляем видимые страницы через requestAnimationFrame
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || status !== 'ready') return undefined;

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        updateVisible();
      });
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    updateVisible();

    return () => {
      container.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [status, pages, updateVisible]);

  // после пересчёта раскладки сразу подтягиваем видимые страницы
  useEffect(() => {
    if (status === 'ready' && pages.length > 0) updateVisible();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, status]);

  const goToPage = (target: number) => {
    const total = countRef.current || 1;
    const page = Math.min(total, Math.max(1, target));
    const container = scrollRef.current;
    const offset = offsetsRef.current[page - 1];
    if (container && typeof offset === 'number') container.scrollTop = offset;
    setPageNo(page);
  };

  // ------------------------------------------------------------ поиск и подсветка

  const clearHighlights = useCallback(() => {
    document.querySelectorAll('.viewer__hl').forEach((element) => element.remove());
  }, []);

  // стёрли запрос в поле — значит не ищем: снимаем подсветку сразу
  useEffect(() => {
    if (searchTerm.trim().length >= 2) return;
    setSearchFor('');
    setActiveMatch(0);
    clearHighlights();
  }, [searchTerm, clearHighlights]);

  /** Красит вхождения запроса на листе: прямоугольники по текстовым объектам pdf.js. */
  const highlightPage = useCallback(async (pageNumber: number) => {
    clearHighlights();
    const pdf = docRef.current;
    const sheet = sheetRefs.current[pageNumber - 1];
    const phrase = searchFor.trim();
    if (!pdf || !sheet || phrase.length < 2) return;

    // в извлечённом тексте дефисы теряются: «свинцово-кислотные» там
    // выглядит как «СВИНЦОВОКИСЛОТНЫЕ», поэтому слова тоже склеиваем
    const words = phrase
      .toUpperCase()
      .replace(/Ё/g, 'Е')
      .split(/\s+/)
      .map((word) => word.replace(/[–—−-]/g, '').replace(/\s+/g, ''))
      .filter((word) => word.length >= 3);
    if (words.length === 0) return;

    try {
      const page = await pdf.getPage(pageNumber);
      const { scale } = metricsRef.current;
      const viewport = page.getViewport({ scale });
      const content = await page.getTextContent();
      for (const raw of content.items) {
        const item = raw as { str?: string; transform: number[]; width?: number; height?: number };
        const text = String(item.str || '').toUpperCase().replace(/Ё/g, 'Е');
        const glued = text.replace(/[–—−-]/g, '').replace(/\s+/g, '');
        if (glued.length < 2) continue;
        const hit = words.some((word) => word.includes(glued) || glued.includes(word));
        if (!hit) continue;

        const [, , , , x, y] = pdfjs.Util.transform(viewport.transform, item.transform);
        const width = Math.max(8, (item.width || 0) * scale);
        const height = Math.max(8, (item.height || 9) * scale);

        const mark = document.createElement('span');
        mark.className = 'viewer__hl';
        mark.style.left = `${Math.round(x)}px`;
        mark.style.top = `${Math.round(y - height)}px`;
        mark.style.width = `${Math.round(width)}px`;
        mark.style.height = `${Math.round(height)}px`;
        sheet.appendChild(mark);
      }
    } catch (error) {
      console.warn('[pdf] подсветка не удалась:', error);
    }
  }, [clearHighlights, searchFor]);

  const highlightRef = useRef(highlightPage);
  highlightRef.current = highlightPage;

  // нашли совпадения — переходим на первую страницу и подсвечиваем
  useEffect(() => {
    if (matches.length === 0) return undefined;
    const index = Math.min(activeMatch, matches.length - 1);
    const pageNumber = matches[index].page;
    goToPage(pageNumber);
    const timer = window.setTimeout(() => {
      void highlightPage(pageNumber);
    }, 260);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matches, activeMatch, pages, highlightPage]);

  // ------------------------------------------------------------ клавиатура

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Ctrl+F/Cmd+F — поиск внутри просмотрщика (в браузере текст PDF не виден).
      // Проверяем и code: в русской раскладке event.key равен «а», а не «f».
      if (
        (event.ctrlKey || event.metaKey)
        && (event.code === 'KeyF' || event.key.toLowerCase() === 'f')
      ) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      // пока печатаем в поле поиска, стрелки двигают курсор, а не страницы
      const target = event.target as HTMLElement | null;
      const isTyping = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (event.key === 'Escape' && !isTyping) onClose();
      if (isTyping) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        goToPage(pageNo + 1);
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goToPage(pageNo - 1);
      }
      if (event.key === '+' || event.key === '=') {
        setFit(false);
        setZoom((current) => Math.min(MAX_ZOOM, current + 0.2));
      }
      if (event.key === '-') {
        setFit(false);
        setZoom((current) => Math.max(MIN_ZOOM, current - 0.2));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, pageNo, pageCount]);

  // ------------------------------------------------------------ разметка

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
              onClick={() => goToPage(pageNo - 1)}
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
              onClick={() => goToPage(pageNo + 1)}
            >
              ›
            </button>
          </div>

          <div className="viewer__group">
            <button
              type="button"
              className="iconbtn"
              aria-label="Уменьшить"
              onClick={() => { setFit(false); setZoom((current) => Math.max(MIN_ZOOM, current - 0.2)); }}
            >
              −
            </button>
            <span className="viewer__zoom">{fit ? 'по ширине' : `${Math.round(zoom * 100)}%`}</span>
            <button
              type="button"
              className="iconbtn"
              aria-label="Увеличить"
              onClick={() => { setFit(false); setZoom((current) => Math.min(MAX_ZOOM, current + 0.2)); }}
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

          <div className="viewer__group viewer__find">
            <input
              ref={searchRef}
              className="input viewer__find-input"
              placeholder="Найти в документе"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setActiveMatch(0);
                  setSearchFor(searchTerm.trim());
                }
                if (event.key === 'Escape') {
                  event.stopPropagation();
                  setSearchTerm('');
                  setSearchFor('');
                  clearHighlights();
                }
              }}
            />
            <span className="viewer__find-count">
              {searching
                ? 'ищу…'
                : searchFor.trim().length < 2
                  ? ''
                  : matches.length
                    ? `${Math.min(activeMatch, matches.length - 1) + 1} из ${matches.length}`
                    : 'не найдено'}
            </span>
            <button
              type="button"
              className="iconbtn"
              aria-label="Предыдущее совпадение"
              disabled={matches.length === 0}
              onClick={() => setActiveMatch((current) => (current - 1 + matches.length) % matches.length)}
            >
              ‹
            </button>
            <button
              type="button"
              className="iconbtn"
              aria-label="Следующее совпадение"
              disabled={matches.length === 0}
              onClick={() => setActiveMatch((current) => (current + 1) % matches.length)}
            >
              ›
            </button>
          </div>
        </div>

        <div className="viewer__canvas" ref={scrollRef}>
          {status === 'loading' ? <div className="viewer__hint">Открываю документ…</div> : null}
          {status === 'error' ? (
            <div className="viewer__hint">
              Не удалось показать документ: {errorText}
              <div style={{ marginTop: 12 }}>
                <Button onClick={() => downloadFile(fileId, name)}>Скачать файл</Button>
              </div>
            </div>
          ) : null}

          {status === 'ready' ? (
            <div className="viewer__pages">
              {pages.map((size, index) => (
                <div
                  key={index}
                  className="viewer__page"
                  data-page={index + 1}
                  ref={(element) => { sheetRefs.current[index] = element; }}
                  style={{ width: size.w, height: size.h }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
