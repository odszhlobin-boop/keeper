# 9. Контракт API

## 9.1. Общие правила

| Правило | Значение |
|---|---|
| Базовый путь | `/api/v1` |
| Версионирование | В пути (`/v1`). Обратно совместимые расширения — без смены версии; ломающие изменения — `/v2` при сохранении `/v1` на период миграции |
| Формат | JSON `application/json; charset=utf-8`, кроме приёма файлов (`multipart/form-data`) и выдачи файлов (поток) |
| Аутентификация | `Authorization: Bearer <accessToken>` (кроме `/auth/login`, `/auth/refresh`, `/healthz`, `/readyz`) |
| Refresh | `POST /auth/refresh` с cookie `refresh_token` (веб) или телом `{refreshToken}` (Electron) |
| Идентификатор запроса | `X-Request-Id` (клиент может прислать свой, иначе генерируется; возвращается в ответе и в теле ошибки) |
| Пагинация | `?_page=1&_limit=50` (максимум 200). Заголовки `X-Total-Count`, `X-Page-Count` |
| Сортировка | `?_sort=title&_order=asc` (белый список полей на каждый ресурс) |
| Частичное обновление | `PATCH` с телом `{ поле: значение }`; отсутствующее поле не изменяется |
| Оптимистичная блокировка | `PATCH` карточки принимает `rowVersion`; при несовпадении `409 VERSION_CONFLICT` с `current` |
| Даты | В запросах и ответах — `YYYY-MM-DD` (даты) и ISO-8601 с зоной (метки времени) |
| Кэширование | Ответы API — `Cache-Control: no-store`; справочники — `ETag` + `max-age=300` |
| Кодировка ошибок | Единый формат (п. 5.5); клиент реагирует на `code`, не на текст |
| Ограничение частоты | Общее — 300 запросов/мин на пользователя; вход — 5/15 мин; выгрузки — 10/час; скачивание файлов — 120/мин |

## 9.2. Аутентификация

| Метод | Путь | Право | Параметры | Ответ |
|---|---|---|---|---|
| POST | `/auth/login` | — | `{username, password}` | `{user, accessToken, expiresIn}` + cookie `refresh_token` |
| POST | `/auth/refresh` | — | cookie/`{refreshToken}` | `{accessToken, expiresIn}` (refresh-roтация) |
| POST | `/auth/logout` | любое | — | `204`; отзыв refresh, `TOKEN_VERSION += 1` при `allSessions=true` |
| GET | `/auth/me` | любое (в т. ч. при `PASSWORD_CHANGE_REQUIRED`) | — | `{user, permissions[]}` |
| POST | `/auth/changePassword` | любое | `{currentPassword, newPassword}` | `{user, accessToken}` |
| GET | `/auth/sessions` | любое | — | Активные сессии пользователя (`REFRESH_TOKENS`) |
| DELETE | `/auth/sessions/:id` | любое | — | `204` (отзыв конкретной сессии) |

Пример `GET /auth/me`:

```json
{
  "user": {
    "id": "17", "username": "ivanov", "displayName": "Иванов И.И.",
    "role": "editor", "division": { "id": 3, "name": "Служба технической документации" },
    "mustChangePassword": false, "allowedSectionIds": [], "allowedDivisionIds": []
  },
  "permissions": ["documents.create", "documents.edit", "versions.create", "reviews.plan", "export.excel"]
}
```

## 9.3. Пользователи

| Метод | Путь | Право | Примечания |
|---|---|---|---|
| GET | `/users` | `users.manage` \| `users.manage_all` | Фильтры: `q`, `role`, `divisionId`, `isActive`; скоуп по правам |
| GET | `/users/:id` | `users.manage` \| `users.manage_all` | `404`, если вне скоупа |
| POST | `/users` | `users.manage` \| `users.manage_all` | `{username, displayName, role, divisionId, email?, allowedSectionIds?, allowedDivisionIds?}`; возвращает `{user, tempPassword}` — пароль показывается один раз |
| PATCH | `/users/:id` | `users.manage` \| `users.manage_all` | Изменение `displayName`, `email`, `role`, `allowed*`. Смена `divisionId` — `409 RULE_VIOLATION` |
| DELETE | `/users/:id` | `users.manage_all` | Запрет самоудаления; `409`, если у пользователя есть созданные карточки |
| POST | `/users/:id/resetPassword` | `users.manage` \| `users.manage_all` | `{user, tempPassword}`; ставит `MUST_CHANGE_PASSWORD = 1`, `TOKEN_VERSION += 1` |
| POST | `/users/:id/deactivate` | `users.manage` \| `users.manage_all` | `IS_ACTIVE = 0`, отзыв сессий |
| POST | `/users/:id/activate` | `users.manage` \| `users.manage_all` | `IS_ACTIVE = 1` |

Правила управления описаны в п. 8.8. Ограничения по разделам/подразделениям передаются списками ID и заменяют прежние целиком.

## 9.4. Права ролей

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/permissions/catalog` | любое | Каталог прав: `[{key, group, label, system}]` |
| GET | `/permissions/me` | любое | Права текущего пользователя (фильтрованные по роли и системности) |
| GET | `/rolePermissions` | `roles.manage` | `{catalog[], roles: {role: [keys]}, editableRoles[]}` |
| PUT | `/rolePermissions/:role` | `roles.manage` | `{permissions: [keys]}`; фильтрация по каталогу; `admin` и системные права не принимаются |

## 9.5. Документы

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/documents` | любое | Список/поиск по картотеке. Фильтры: `q`, `sectionId` (с поддеревом), `sectionPath`, `docTypeId`, `status` (список через запятую), `divisionId`, `tagIds` (через запятую), `responsibleId`, `dateFrom`, `dateTo`, `reviewState` (`overdue`\|`soon`\|`upcoming`\|`none`), `hasFiles`, `sort`, `_page`, `_limit` |
| GET | `/documents/:id` | любое | Карточка целиком: реквизиты, раздел (с путём), теги, подразделение, ответственный, текущая версия, вложения, последние пересмотры, связи, счётчики |
| POST | `/documents` | `documents.create` | Создание карточки. Обязательны `regNumber`, `title`, `sectionId`, `docTypeId`, `divisionId`, `status` |
| PATCH | `/documents/:id` | `documents.edit` | Частичное обновление + `rowVersion`. Теги передаются списком ID (`tagIds`) |
| POST | `/documents/:id/clone` | `documents.create` | Копия как основа нового документа: `{regNumber, title, copyFiles}` |
| POST | `/documents/:id/status` | `documents.status` \| `versions.approve` | `{status, reason?, replacedByDocumentId?}`; правила — п. 6.8 |
| POST | `/documents/:id/restore` | `documents.status` | Восстановление из корзины (`IS_DELETED = 0`) |
| DELETE | `/documents/:id` | `documents.delete` | Помещение в корзину (soft delete) |
| DELETE | `/documents/:id/purge` | `documents.purge` | Безвозвратное удаление, требует `?reason=…` |
| GET | `/documents/:id/history` | `audit.view` \| `documents.edit` | Аудит по документу, постранично |
| GET | `/documents/:id/links` | любое | Связи документа (заменяет / дополняет / см. также) |
| POST | `/documents/:id/links` | `documents.edit` | `{targetId, linkType, comment?}`; дубликат → `409` |
| DELETE | `/documents/:id/links/:linkId` | `documents.edit` | Удаление связи |
| GET | `/documents/checkRegNumber` | `documents.create` \| `documents.edit` | `?regNumber=…&excludeId=…` → `{available: boolean}` (подсказка в форме) |
| GET | `/documents/duplicates` | `documents.edit` | Кандидаты в дубли: совпадение `NORM_TITLE` или SHA-256 файлов |

## 9.6. Версии

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/documents/:id/versions` | любое | Версии документа, новые сверху |
| POST | `/documents/:id/versions` | `versions.create` | `{versionNo, versionDate, changeSummary?}` → версия в `DRAFT` |
| PATCH | `/versions/:id` | `versions.edit` | Правка черновика (`versionNo`, `versionDate`, `changeSummary`) |
| POST | `/versions/:id/submit` | `versions.edit` | `DRAFT → ON_APPROVAL` |
| POST | `/versions/:id/approve` | `versions.approve` | `ON_APPROVAL → APPROVED`, `IS_CURRENT = 1`, прежняя → `SUPERSEDED`, пересчёт `NEXT_REVIEW_DATE` (транзакция) |
| POST | `/versions/:id/reject` | `versions.approve` | `ON_APPROVAL → DRAFT`, `{reason}` |
| DELETE | `/versions/:id` | `versions.create` | Только `DRAFT`; иначе `409 RULE_VIOLATION` |

## 9.7. Файлы

| Метод | Путь | Право | Описание |
|---|---|---|---|
| POST | `/files` | `versions.create` \| `documents.edit` | `multipart/form-data`: `file`, `documentId`, `versionId?`, `kind`. Ответ — метаданные |
| GET | `/files/:id` | любое | Поток файла; `Range`, `ETag`, `Content-Disposition` |
| GET | `/files/:id/meta` | любое | `{id, originalName, mime, sizeBytes, sha256, uploadedBy, uploadedAt}` |
| DELETE | `/files/:id` | `documents.edit` | Пометка `IS_DELETED = 1` |
| GET | `/documents/:id/files` | любое | Все вложения карточки (с указанием версии) |

## 9.8. Пересмотры

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/reviews` | любое | Журнал пересмотров. Фильтры: `documentId`, `result` (`open`\|`ACTUAL`\|`REVISED`\|`CANCELLED`), `divisionId`, `responsibleId`, `dueFrom`, `dueTo`, `overdueOnly`, `sort`, пагинация |
| GET | `/reviews/queue` | любое | Очередь контроля: `?window=90` → `{overdue[], soon[], upcoming[]}` с карточками документов |
| POST | `/documents/:id/reviews` | `reviews.plan` | `{plannedDate, dueDate, responsibleId?, reviewType?}`; документ → `REVIEW` |
| PATCH | `/reviews/:id` | `reviews.plan` | Перенос срока, смена ответственного (пока не закрыт) |
| POST | `/reviews/:id/close` | `reviews.close` | `{result, newPeriodMonths?, comment?}` → документ → `ACTIVE`, `NEXT_REVIEW_DATE` пересчитывается (транзакция) |
| DELETE | `/reviews/:id` | `reviews.plan` | Отмена открытого пересмотра; документ возвращается в `ACTIVE` |

## 9.9. Справочники

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/reference/sections` | любое | Разделы деревом (`?flat=1` — плоским списком) |
| GET | `/reference/docTypes` | любое | Виды документов |
| GET | `/reference/divisions` | любое | Подразделения |
| GET | `/reference/tags` | любое | Теги: `?q=…&limit=50` — автодополнение по `NORM_NAME` |
| GET | `/reference/reviewPeriods` | любое | Периодичности пересмотра |
| GET | `/reference/statuses` | любое | Статусы с подписями и допустимыми переходами |
| GET | `/reference/bundle` | любое | Полный справочник одним ответом с `ETag` — для кэша клиента |
| POST/PATCH/DELETE | `/reference/sections[/:id]` | `sections.manage` | CRUD разделов; удаление с `409`, если есть документы |
| POST/PATCH/DELETE | `/reference/docTypes[/:id]` | `reference.manage` | CRUD видов |
| POST/PATCH/DELETE | `/reference/divisions[/:id]` | `reference.manage` | CRUD подразделений |
| POST/PATCH/DELETE | `/reference/tags[/:id]` | `tags.manage` | CRUD тегов; слияние дублей `POST /reference/tags/:id/merge` |
| PUT | `/reference/reviewPeriods` | `reference.manage` | Полная замена набора периодичностей |

## 9.10. Поиск

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/search?q=…` | любое | Глобальный поиск: документы (наименование, номер, аннотация, ключевые слова, теги, раздел) + подсказки. Параметр `scope=metadata\|fulltext` (вторая очередь) |
| GET | `/search/suggest?q=…` | любое | Автодополнение: до 10 документов + до 5 тегов + до 5 разделов |
| GET | `/search/facets` | любое | Счётчики для фасетов по текущему отбору: по статусам, разделам, видам, тегам, `reviewState` |

## 9.11. Статистика

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/stats/summary` | любое | `{total, byStatus{}, byDivision[], byDocType[], reviewOverdue, reviewSoon, filesCount, storageBytes}` |
| GET | `/stats/reviewTrends` | любое | Пересмотры по месяцам за 12 месяцев: `[{month, planned, closedOnTime, closedLate, overdue}]` |
| GET | `/stats/sections` | любое | По разделам: количество документов, просроченных, доля актуальных |
| GET | `/stats/documents/:id` | любое | Локальная статистика карточки: число версий, файлов, пересмотров, история изменения статусов |

## 9.12. Экспорт

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/export/documents.xlsx` | `export.excel` | Реестр по текущему отбору (те же параметры, что `GET /documents`). Поток XLSX. Лимит `EXPORT_MAX_ROWS` |
| GET | `/export/reviews.xlsx` | `export.excel` | Журнал пересмотров |
| GET | `/export/documents/:id.xlsx` | `export.excel` | Карточка документа с версиями и связями |
| GET | `/export/documents/:id.pdf` | `export.excel` | Печатная форма карточки (вторая очередь; в первой — печать браузером) |

Имя файла: `Реестр_документов_<YYYY-MM-DD>_<hash>.xlsx` (транслитерация и RFC 5987 для кириллицы).

## 9.13. Синхронизация (для офлайн-клиента)

| Метод | Путь | Право | Описание |
|---|---|---|---|
| GET | `/sync/pull?since=<ISO>&limit=500` | любое | Дельта: изменённые с момента `since` документы и справочники + `deletions[]` + `serverTime`. Клиент передаёт `serverTime` в следующий запрос |
| POST | `/sync/batch` | по каждой сущности отдельно | `{drafts: [{clientId, entity, action, payload, rowVersion}], deletions: [{entity, id, rowVersion}]}`. Применяется в одной транзакции; ответ — построчный результат `{clientId, status: applied\|conflict\|rejected, current?}` |
| GET | `/sync/state` | любое | `{serverTime, registryVersion, documentCount, lastChangeAt}` — для решения, нужна ли полная перезагрузка кэша |

Права в `/sync/batch` проверяются **по каждой записи**: нельзя через синхронизацию удалить карточку, не имея `documents.delete` (это был обход модели прав в прототипе).

## 9.14. Служебные

| Метод | Путь | Аутентификация | Описание |
|---|---|---|---|
| GET | `/healthz` | — | Процесс жив |
| GET | `/readyz` | — | СУБД и файловое хранилище доступны |
| GET | `/version` | — | `{version, build, builtAt, apiVersion}` |
| GET | `/admin/consistency` | `users.manage_all` | Проверка инвариантов: одна актуальная версия, отсутствующие файлы, осиротевшие записи |

## 9.15. Основные DTO

**Документ в списке** (`GET /documents`):

```json
{
  "id": 4711,
  "regNumber": "СТП 07-2026",
  "title": "Порядок ведения технической документации",
  "status": "ACTIVE",
  "docType": { "id": 2, "code": "REG", "name": "Регламент" },
  "section": { "id": 12, "code": "01.02", "name": "Электроснабжение / Воздушные линии", "path": "01/01.02" },
  "division": { "id": 3, "name": "Служба технической документации" },
  "tags": [ { "id": 8, "name": "ВЛ" }, { "id": 19, "name": "эксплуатация" } ],
  "responsible": { "id": "17", "displayName": "Иванов И.И." },
  "docDate": "2026-03-12",
  "effectiveDate": "2026-04-01",
  "nextReviewDate": "2027-04-01",
  "reviewState": "ok",
  "currentVersion": { "id": 902, "versionNo": "1.2", "state": "APPROVED", "versionDate": "2026-10-05" },
  "filesCount": 3,
  "updatedAt": "2026-10-05T11:42:10+03:00",
  "rowVersion": 7
}
```

**Карточка** (`GET /documents/:id`) добавляет: `annotation`, `keywords`, `notes`, `versions[]`, `files[]`, `reviews[]` (последние 5), `links[]`, `createdBy/At`, `updatedBy/At`, `stats{}`.

**Пересмотр** (`GET /reviews`):

```json
{
  "id": 331,
  "document": { "id": 4711, "regNumber": "СТП 07-2026", "title": "…", "status": "REVIEW" },
  "reviewType": "PLANNED",
  "plannedDate": "2026-11-01",
  "dueDate": "2026-12-01",
  "responsible": { "id": "17", "displayName": "Иванов И.И." },
  "result": null,
  "completedAt": null,
  "overdueDays": 23
}
```

## 9.16. Правила фильтрации и сортировки

| Ресурс | Сортировка (белый список) | Особенности фильтров |
|---|---|---|
| `documents` | `title`, `regNumber`, `status`, `docDate`, `nextReviewDate`, `updatedAt` | `sectionId` включает поддерево по `PATH`; `tagIds` — «любой из» (`any`) или «все» (`all`) через `tagMode` |
| `reviews` | `dueDate`, `plannedDate`, `documentTitle` | `result=open` — незакрытые; `overdueOnly=1` — `dueDate < today AND result IS NULL` |
| `users` | `username`, `displayName`, `role`, `lastLoginAt` | Только внутри скоупа |
| `files` | `uploadedAt`, `originalName` | По документу |

Неизвестное поле сортировки → `400 VALIDATION_FAILED` (в прототипе динамический `ORDER BY` собирался из тела запроса — недопустимая практика).

## 9.17. Сводка по нагрузке на API

| Группа | Число эндпоинтов | Замечание |
|---|---|---|
| Аутентификация | 7 | Включая управление сессиями |
| Пользователи | 8 | Включая деактивацию |
| Права | 4 | Включая каталог |
| Документы | 15 | Основная нагрузка |
| Версии | 7 | |
| Файлы | 5 | Тяжёлые |
| Пересмотры | 6 | |
| Справочники | 25 | 7 на чтение + 18 администрирования; кэшируется |
| Поиск | 3 | Высокая частота — под лимитом |
| Статистика | 4 | Кэш 60 с |
| Экспорт | 4 | Под лимитом 10/час |
| Синхронизация | 3 | |
| Служебные | 4 | |
| **Итого** | **95** | Полный перечень — Приложение Б |
