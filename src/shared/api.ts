import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import { touchLastSync } from './offline';
import { getAdminToken } from './lib';

const baseUrl = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/v1`;

export type ValidityState = 'expired' | 'expiring' | 'active' | 'perpetual' | 'cancelled';

export interface SectionRef {
  id: number;
  name: string;
  path?: string;
  color?: string | null;
  isArchived?: boolean;
}

export interface SectionNode {
  id: number;
  parentId: number | null;
  name: string;
  path: string;
  levelNo: number;
  sortOrder: number;
  isHidden: boolean;
  isArchived: boolean;
  color: string | null;
  icon: string | null;
  description: string | null;
  documentsCount?: number;
  children: SectionNode[];
}

export interface FileDto {
  id: number;
  documentId: number;
  kind: string;
  originalName: string;
  mime: string | null;
  sizeBytes: number;
  sha256: string | null;
  uploadedAt: string | null;
}

export interface AuditDto {
  id: number;
  at: string | null;
  ip?: string | null;
  isAdmin: boolean;
  action: string;
  entity: string | null;
  entityId: number | null;
  documentId?: number | null;
  payload?: unknown;
}

export interface DocumentListItem {
  id: number;
  regNumber: string;
  title: string;
  section: SectionRef | null;
  docDate: string | null;
  effectiveDate: string | null;
  validUntil: string | null;
  isCancelled: boolean;
  validityState: ValidityState;
  validityLabel: string;
  validityDays: number | null;
  filesCount: number;
  mainFileId: number | null;
  mainFileName: string | null;
  mainFileMime: string | null;
  rowVersion: number;
  isDeleted: boolean;
  /** при поиске: где нашлось — номер, название или только текст документа */
  matchType?: 'number' | 'title' | 'text';
  updatedAt: string | null;
}

export interface FindMatch {
  page: number;
  snippet: string;
}

export interface FindResult {
  pageCount: number;
  total: number;
  matches: FindMatch[];
}

/** Файл карточки: для выбора, какой открыть, если их несколько. */
export interface DocumentFileDto {
  id: number;
  kind: string;
  originalName: string;
  mime?: string | null;
  sizeBytes: number;
}

export interface DocumentTextInfo {
  chars: number;
  pages: number;
  extractedAt: string | null;
}

export interface DocumentTextDto {
  preview: string;
  chars: number;
  pages: number;
}

export interface DocumentFull extends DocumentListItem {
  notes: string | null;
  files: FileDto[];
  history: AuditDto[];
  textInfo: DocumentTextInfo;
  text: DocumentTextDto | null;
}

export interface ValidityQueueDto {
  window: number;
  counts: { expired: number; expiring: number; upcoming: number };
  expired: DocumentListItem[];
  expiring: DocumentListItem[];
  upcoming: DocumentListItem[];
}

export interface BundleDto {
  sections: SectionNode[];
  sectionColors: string[];
  sectionIcons: string[];
}

export interface SummaryDto {
  total: number;
  validity: { expired: number; expiring: number; active: number; perpetual: number; cancelled: number };
  nearestValidUntil: string | null;
  files: { count: number; bytes: number };
  sections: number;
}

export type ListParams = Record<string, string | number | undefined>;

function cleanParams(params: ListParams): ListParams {
  const out: ListParams = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '' && value !== null) out[key] = value;
  }
  return out;
}

const rawBaseQuery = fetchBaseQuery({
  baseUrl,
  prepareHeaders: (headers) => {
    const token = getAdminToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
});

// каждый успешный ответ — повод обновить отметку «данные на …» для офлайна
const baseQuery: typeof rawBaseQuery = async (args, apiArg, extraOptions) => {
  const result = await rawBaseQuery(args, apiArg, extraOptions);
  if (!result.error) touchLastSync();
  return result;
};

export const api = createApi({
  reducerPath: 'api',
  baseQuery,
  tagTypes: ['Documents', 'Document', 'Reference', 'Validity', 'Audit', 'Session', 'Stats'],
  endpoints: (build) => ({
    // ---- картотека
    getDocuments: build.query<{ items: DocumentListItem[]; total: number }, ListParams>({
      query: (params) => ({ url: '/documents', params: cleanParams(params) }),
      transformResponse: (rows: DocumentListItem[], meta) => ({
        items: rows,
        total: Number(meta?.response?.headers.get('X-Total-Count') ?? rows.length),
      }),
      providesTags: ['Documents'],
    }),
    getDocument: build.query<DocumentFull, number>({
      query: (id) => `/documents/${id}`,
      providesTags: (_result, _error, id) => [{ type: 'Document', id }],
    }),
    /** Список файлов карточки — для выбора, что открыть. */
    getDocumentFiles: build.query<DocumentFileDto[], number>({
      query: (id) => `/documents/${id}/files`,
    }),
    /** Где в документе встречается запрос: страницы и фрагменты. */
    findInFile: build.query<FindResult, { id: number; q: string }>({
      query: ({ id, q }) => ({ url: `/files/${id}/find`, params: { q } }),
    }),
    checkRegNumber: build.query<{ available: boolean }, { regNumber: string; excludeId?: number }>({
      query: ({ regNumber, excludeId }) => ({
        url: '/documents/checkRegNumber',
        params: { regNumber, excludeId },
      }),
    }),
    createDocument: build.mutation<DocumentFull, FormData>({
      query: (body) => ({ url: '/documents', method: 'POST', body }),
      invalidatesTags: ['Documents', 'Reference', 'Stats', 'Validity'],
    }),
    updateDocument: build.mutation<DocumentFull, { id: number; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/documents/${id}`, method: 'PATCH', body }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Document', id }, 'Documents', 'Reference', 'Validity'],
    }),

    // ---- срок действия
    setValidity: build.mutation<DocumentFull, { id: number; body: FormData }>({
      query: ({ id, body }) => ({ url: `/documents/${id}/validity`, method: 'POST', body }),
      invalidatesTags: ['Documents', 'Reference', 'Stats', 'Validity', 'Document'],
    }),
    cancelDocument: build.mutation<DocumentFull, { id: number; reason: string }>({
      query: ({ id, reason }) => ({ url: `/documents/${id}/cancel`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Documents', 'Stats', 'Validity', 'Document'],
    }),
    reinstateDocument: build.mutation<DocumentFull, number>({
      query: (id) => ({ url: `/documents/${id}/reinstate`, method: 'POST' }),
      invalidatesTags: ['Documents', 'Stats', 'Validity', 'Document'],
    }),
    getValidityQueue: build.query<ValidityQueueDto, number | void>({
      query: (window) => ({ url: '/documents/expiring', params: window ? { window } : {} }),
      providesTags: ['Validity'],
    }),

    // ---- корзина
    trashDocument: build.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/documents/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Documents', 'Reference', 'Stats', 'Validity'],
    }),
    restoreDocument: build.mutation<DocumentFull, number>({
      query: (id) => ({ url: `/documents/${id}/restore`, method: 'POST' }),
      invalidatesTags: ['Documents', 'Stats'],
    }),
    purgeDocument: build.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/documents/${id}/purge`, method: 'DELETE' }),
      invalidatesTags: ['Documents', 'Stats'],
    }),

    // ---- файлы
    extractText: build.mutation<{ pages: number; chars: number; empty: boolean; error: string | null }, number>({
      query: (id) => ({ url: `/documents/${id}/extract-text`, method: 'POST' }),
      invalidatesTags: (_r, _e, id) => [{ type: 'Document', id }],
    }),
    uploadFile: build.mutation<FileDto, FormData>({
      query: (body) => ({ url: '/files', method: 'POST', body }),
      invalidatesTags: ['Document', 'Documents'],
    }),
    deleteFile: build.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/files/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Document', 'Documents'],
    }),

    // ---- справочники
    getBundle: build.query<BundleDto, void>({
      query: () => '/reference/bundle',
      providesTags: ['Reference'],
    }),
    createSection: build.mutation<SectionNode, Record<string, unknown>>({
      query: (body) => ({ url: '/reference/sections', method: 'POST', body }),
      invalidatesTags: ['Reference', 'Documents'],
    }),
    updateSection: build.mutation<SectionNode, { id: number; body: Record<string, unknown> }>({
      query: ({ id, body }) => ({ url: `/reference/sections/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Reference', 'Documents'],
    }),
    deleteSection: build.mutation<{ ok: boolean }, number>({
      query: (id) => ({ url: `/reference/sections/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Reference', 'Documents'],
    }),

    // ---- статистика и аудит
    getSummary: build.query<SummaryDto, void>({
      query: () => '/stats/summary',
      providesTags: ['Stats'],
    }),
    getAudit: build.query<{ items: AuditDto[]; total: number }, ListParams>({
      query: (params) => ({ url: '/admin/audit', params: cleanParams(params) }),
      providesTags: ['Audit'],
    }),

    // ---- админ-режим
    elevate: build.mutation<{ admin: boolean; token: string; expiresIn: string }, { password: string }>({
      query: (body) => ({ url: '/admin/elevate', method: 'POST', body }),
    }),
    dropAdmin: build.mutation<{ admin: boolean }, void>({
      query: () => ({ url: '/admin/drop', method: 'POST' }),
    }),
    getSession: build.query<{ admin: boolean }, void>({
      query: () => '/admin/session',
      providesTags: ['Session'],
    }),
    changeAdminPassword: build.mutation<{ ok: boolean }, { currentPassword: string; nextPassword: string }>({
      query: (body) => ({ url: '/admin/password', method: 'PUT', body }),
    }),
  }),
});

export const {
  useGetDocumentsQuery,
  useGetDocumentQuery,
  useFindInFileQuery,
  useLazyGetDocumentFilesQuery,
  useCheckRegNumberQuery,
  useCreateDocumentMutation,
  useUpdateDocumentMutation,
  useSetValidityMutation,
  useCancelDocumentMutation,
  useReinstateDocumentMutation,
  useGetValidityQueueQuery,
  useTrashDocumentMutation,
  useRestoreDocumentMutation,
  usePurgeDocumentMutation,
  useExtractTextMutation,
  useUploadFileMutation,
  useDeleteFileMutation,
  useGetBundleQuery,
  useCreateSectionMutation,
  useUpdateSectionMutation,
  useDeleteSectionMutation,
  useGetSummaryQuery,
  useGetAuditQuery,
  useElevateMutation,
  useDropAdminMutation,
  useGetSessionQuery,
  useChangeAdminPasswordMutation,
} = api;

export const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api/v1`;

/** Открыть документ в новой вкладке браузера (inline). */
export function openFile(fileId: number): void {
  window.open(`${apiBase}/files/${fileId}`, '_blank', 'noopener');
}

/** Скачать файл на диск. */
export function downloadFile(fileId: number, fileName?: string): void {
  const link = document.createElement('a');
  link.href = `${apiBase}/files/${fileId}?download=1`;
  if (fileName) link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
