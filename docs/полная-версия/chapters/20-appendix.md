# Приложения

## Приложение А. Карта соответствия объектов InspectionList → KEEPER

### А.1. Таблицы базы данных

| InspectionList | KEEPER | Характер переноса |
|---|---|---|
| `FILIALS` | `DIVISIONS` (+ копия в базе учёток) | Прямое соответствие имён |
| `VOLTAGES` | `DOC_TYPES` | Ось классификации; структура та же |
| `LINES` (паспорт линии) | `SECTIONS` | Иерархия вместо плоского списка; паспортные поля не нужны |
| `ELEMENTS`, `DEFECT_TYPES` | `SECTIONS` (уровень 3), `TAGS` | Классификация и метки |
| `PHASES`, `PHASE_ELEMENT_IDS`, `garlandElementIds` | — | Нет аналога |
| `FILIAL_VOLTAGE_FILTER` | — | Заменено скоупом по подразделению и разделу |
| `INSPECTION_SHEETS` | `DOCUMENTS` | Прямое соответствие роли «родительская запись учёта» |
| `DEFECT_RECORDS` | `DOC_VERSIONS` + `DOC_REVIEWS` | Одна сущность с жизненным циклом разделена на две по смыслу |
| `USERS` | `USERS` | Прямое соответствие + поля блокировки и `TOKEN_VERSION` |
| `USER_ALLOWED_LINES` | `USER_ALLOWED_SECTIONS` | Ограничение по объектам |
| `USER_ALLOWED_VOLTAGES` | `USER_ALLOWED_DIVISIONS` | Ограничение по организациям |
| `ROLE_PERMISSIONS` | `ROLE_PERMISSIONS` | Прямое соответствие |
| — | `DOC_FILES` | **Новое**: подсистема файлов |
| — | `DOC_TAGS` | **Новое**: связь M:N |
| — | `DOC_LINKS` | **Новое**: связи между документами |
| — | `SEARCH_TOKENS` | **Новое**: поисковый индекс |
| — | `AUDIT_LOG` | **Новое**: журнал действий |
| — | `SYNC_DELETIONS` | **Новое**: удаления для офлайн-клиентов |
| — | `SCHEMA_MIGRATIONS` | **Новое**: журнал миграций |
| — | `REFRESH_TOKENS` | **Новое**: управление сессиями |
| — | `REVIEW_PERIODS` | **Новое**: справочник периодичностей |

### А.2. Модули сервера

| InspectionList | KEEPER | Перенос |
|---|---|---|
| `index.js` (конвейер) | `index.js` + `middleware/*` | Перенос с разбиением на модули и добавлением request-id, health, shutdown |
| `lib/fbDb.js` | `lib/db.js` | Перенос с исправлением fail-open и добавлением `queryPage`, таймаутов |
| `lib/auth.js` | `lib/auth.js` + `middleware/requireAuth.js` | Перенос + refresh, `TOKEN_VERSION`, блокировки |
| `lib/permissions.js` | `lib/permissions.js` | Механизм переносится, реестр прав — новый |
| `lib/tenancy.js` | `lib/scope.js` | Идея переносится, семантика другая (пересечение, а не перезапись) |
| `lib/schema.js` | `lib/migrator.js` + `db/migrations/*` | **Заменено** на версионированный мигратор |
| `lib/usersDb.js` | `db/migrations/*` + `lib/bootstrap.js` | DDL в миграции, создание админа в bootstrap |
| `lib/config.js` (3 строки) | `lib/config.js` (zod-схема) | **Переработано** |
| `routes/auth.js` (500+ строк) | `routes/auth.js` + `routes/users.js` | Разделено по ответственности |
| `routes/sheets.js` | `routes/documents.js` | Новый домен; перенесены паттерны (409 с `existing`, `X-Total-Count`) |
| `routes/defects.js` | `routes/versions.js` + `routes/reviews.js` | Разделено |
| `routes/reference.js` | `routes/reference.js` | Прямое соответствие структуры |
| `routes/sync.js` | `routes/sync.js` | Перенесён каркас, исправлены транзакции и права |
| `routes/permissions.js` | `routes/permissions.js` | Перенос |
| — | `routes/files.js`, `lib/files.js` | **Новое** |
| — | `routes/search.js`, `lib/search.js` | **Новое** |
| — | `routes/exportRoutes.js`, `lib/exporter.js` | Новое размещение (было на клиенте) |
| — | `routes/stats.js` | Новое (было частично) |
| — | `lib/audit.js` | **Новое** |
| `seed/*.json` | `seed/*.json` + `GET /reference/bundle` | Seed только для первичного заполнения |

### А.3. Модули клиента

| InspectionList | KEEPER | Перенос |
|---|---|---|
| `shared/ui/*` (23 используемых) | `shared/ui/*` (23 перенесённых + 14 новых) | Копирование с локализацией текстов |
| `shared/lib/{classNames,logger,toast,store/buildSlice}` | То же | Копирование без изменений |
| `shared/lib/hooks/*` (9) | То же + `usePermission`, `usePagination`, `useDraft` | Копирование + добавления |
| `shared/lib/api/apiUrl.ts` | `shared/lib/platform/*` | Расширено до адаптера окружения (браузер/Electron) |
| `shared/lib/offline/*` (localStorage) | `shared/lib/offline/*` (IndexedDB + очередь) | **Переработано** |
| `shared/lib/db/localDb.ts` (мёртвый) | `shared/lib/db/cache.ts` (рабочий) | Реализовано по назначению |
| `shared/api/rtkApi.ts` | `shared/api/rtkApi.ts` | Копирование + refresh вместо перезагрузки |
| `shared/styles/{tokens,themes,mixins,print}` | То же | Копирование с чисткой `--layout-*` |
| `shared/config/reference/*` | `shared/lib/cache/reference.ts` | Из бандла — в кэш с фоновым обновлением |
| `shared/const/*` | То же | Ключи хранилища переименованы |
| `entities/User` | `entities/User` | Скелет перенесён, роли/права/лейблы новые |
| `entities/{InspectionSheet,DefectRecord,InspectionLine}` | `entities/{Document,DocumentVersion,Attachment,Review,Reference}` | Новые сущности |
| `widgets/{PageLoader,PageError}` | То же | Копирование |
| `widgets/{Navbar,SheetsList,DefectTable,GlobalDefectSearch}` | `widgets/{Navbar,DocumentsRegistry,DocumentHeader,VersionsPanel,AttachmentsPanel,ReviewHistory,ReviewsTable,ReviewQueue,GlobalSearch,UsersTable,RolePermissionMatrix,ReferenceEditor}` | Новые; перенесены приёмы (слот в навигации, разделение `useX`/`useXView`, чистые функции в `lib`) |
| `features/*` (13) | `features/*` (16) | Новые; перенесены паттерны (thunk с таймаутом, админ-матрица, генератор паролей) |
| `pages/*` (7) | `pages/*` (11) | Новые; перенесён скелет (lazy, `DynamicModuleLoader`, `RequireAuth`) |
| `app/*` | `app/*` | Копирование скелета с исправлениями (мемоизация store, тема до первого рендера) |

## Приложение Б. Сводный реестр эндпоинтов

| № | Метод | Путь | Право | Назначение |
|---|---|---|---|---|
| 1 | POST | `/auth/login` | — | Вход |
| 2 | POST | `/auth/refresh` | — | Обновление access-токена |
| 3 | POST | `/auth/logout` | любое | Выход |
| 4 | GET | `/auth/me` | любое | Текущий пользователь и права |
| 5 | POST | `/auth/changePassword` | любое | Смена своего пароля |
| 6 | GET | `/auth/sessions` | любое | Активные сессии |
| 7 | DELETE | `/auth/sessions/:id` | любое | Отзыв сессии |
| 8 | GET | `/users` | `users.manage`/`_all` | Список пользователей |
| 9 | GET | `/users/:id` | `users.manage`/`_all` | Пользователь |
| 10 | POST | `/users` | `users.manage`/`_all` | Создание (+ временный пароль) |
| 11 | PATCH | `/users/:id` | `users.manage`/`_all` | Изменение |
| 12 | DELETE | `/users/:id` | `users.manage_all` | Удаление |
| 13 | POST | `/users/:id/resetPassword` | `users.manage`/`_all` | Сброс пароля |
| 14 | POST | `/users/:id/deactivate` | `users.manage`/`_all` | Деактивация |
| 15 | POST | `/users/:id/activate` | `users.manage`/`_all` | Активация |
| 16 | GET | `/permissions/catalog` | любое | Каталог прав |
| 17 | GET | `/permissions/me` | любое | Свои права |
| 18 | GET | `/rolePermissions` | `roles.manage` | Матрица прав |
| 19 | PUT | `/rolePermissions/:role` | `roles.manage` | Сохранение прав роли |
| 20 | GET | `/documents` | любое | Реестр/поиск |
| 21 | GET | `/documents/:id` | любое | Карточка |
| 22 | POST | `/documents` | `documents.create` | Создание |
| 23 | PATCH | `/documents/:id` | `documents.edit` | Изменение |
| 24 | POST | `/documents/:id/clone` | `documents.create` | Копия |
| 25 | POST | `/documents/:id/status` | `documents.status` | Смена статуса |
| 26 | POST | `/documents/:id/restore` | `documents.status` | Восстановление из корзины |
| 27 | DELETE | `/documents/:id` | `documents.delete` | В корзину |
| 28 | DELETE | `/documents/:id/purge` | `documents.purge` | Безвозвратно |
| 29 | GET | `/documents/:id/history` | `audit.view` | История |
| 30 | GET | `/documents/:id/links` | любое | Связи |
| 31 | POST | `/documents/:id/links` | `documents.edit` | Добавить связь |
| 32 | DELETE | `/documents/:id/links/:linkId` | `documents.edit` | Удалить связь |
| 33 | GET | `/documents/checkRegNumber` | `documents.create` | Проверка уникальности |
| 34 | GET | `/documents/duplicates` | `documents.edit` | Кандидаты в дубли |
| 35 | GET | `/documents/:id/versions` | любое | Версии |
| 36 | POST | `/documents/:id/versions` | `versions.create` | Новая версия |
| 37 | PATCH | `/versions/:id` | `versions.edit` | Правка черновика |
| 38 | POST | `/versions/:id/submit` | `versions.edit` | На утверждение |
| 39 | POST | `/versions/:id/approve` | `versions.approve` | Утвердить |
| 40 | POST | `/versions/:id/reject` | `versions.approve` | Вернуть на доработку |
| 41 | DELETE | `/versions/:id` | `versions.create` | Удалить черновик |
| 42 | POST | `/files` | `versions.create`/`documents.edit` | Загрузка файла |
| 43 | GET | `/files/:id` | любое | Скачивание |
| 44 | GET | `/files/:id/meta` | любое | Метаданные файла |
| 45 | DELETE | `/files/:id` | `documents.edit` | Удаление файла |
| 46 | GET | `/documents/:id/files` | любое | Вложения карточки |
| 47 | GET | `/reviews` | любое | Журнал пересмотров |
| 48 | GET | `/reviews/queue` | любое | Очередь контроля |
| 49 | POST | `/documents/:id/reviews` | `reviews.plan` | Назначить пересмотр |
| 50 | PATCH | `/reviews/:id` | `reviews.plan` | Перенести срок |
| 51 | POST | `/reviews/:id/close` | `reviews.close` | Закрыть пересмотр |
| 52 | DELETE | `/reviews/:id` | `reviews.plan` | Отменить пересмотр |
| 53 | GET | `/reference/sections` | любое | Разделы |
| 54 | GET | `/reference/docTypes` | любое | Виды документов |
| 55 | GET | `/reference/divisions` | любое | Подразделения |
| 56 | GET | `/reference/tags` | любое | Теги |
| 57 | GET | `/reference/reviewPeriods` | любое | Периодичности |
| 58 | GET | `/reference/statuses` | любое | Статусы и переходы |
| 59 | GET | `/reference/bundle` | любое | Полный справочник (для кэша) |
| 60–63 | CRUD | `/reference/sections[/:id]` | `sections.manage` | Разделы |
| 64–67 | CRUD | `/reference/docTypes[/:id]` | `reference.manage` | Виды |
| 68–71 | CRUD | `/reference/divisions[/:id]` | `reference.manage` | Подразделения |
| 72–76 | CRUD + merge | `/reference/tags[/:id]` | `tags.manage` | Теги |
| 77 | PUT | `/reference/reviewPeriods` | `reference.manage` | Периодичности |
| 78 | GET | `/search` | любое | Глобальный поиск |
| 79 | GET | `/search/suggest` | любое | Автодополнение |
| 80 | GET | `/search/facets` | любое | Фасеты |
| 81 | GET | `/stats/summary` | любое | Сводка |
| 82 | GET | `/stats/reviewTrends` | любое | Тренды пересмотров |
| 83 | GET | `/stats/sections` | любое | Статистика по разделам |
| 84 | GET | `/stats/documents/:id` | любое | Статистика карточки |
| 85 | GET | `/export/documents.xlsx` | `export.excel` | Реестр |
| 86 | GET | `/export/reviews.xlsx` | `export.excel` | Журнал пересмотров |
| 87 | GET | `/export/documents/:id.xlsx` | `export.excel` | Карточка |
| 88 | GET | `/export/documents/:id.pdf` | `export.excel` | Карточка PDF (2-я очередь) |
| 89 | GET | `/sync/pull` | любое | Дельта |
| 90 | POST | `/sync/batch` | по сущности | Приём очереди |
| 91 | GET | `/sync/state` | любое | Состояние синхронизации |
| 92 | GET | `/healthz` | — | Живость |
| 93 | GET | `/readyz` | — | Готовность |
| 94 | GET | `/version` | — | Версия |
| 95 | GET | `/admin/consistency` | `users.manage_all` | Проверка целостности |

## Приложение В. Контрольный список приёмки архитектуры

Проверяется до начала реализации (архитектурная приёмка) и повторно — на этапе 7.

### В.1. Модель данных

| № | Проверка | Готово |
|---|---|---|
| 1 | Все сущности требований п. 1.4 имеют таблицы | ☐ |
| 2 | Статусы документа и версии описаны и не противоречат друг другу | ☐ |
| 3 | Инвариант «одна актуальная версия» формально задан и проверяется | ☐ |
| 4 | Справочники не имеют двух источников истины | ☐ |
| 5 | Удаление двухступенчатое, восстановление возможно | ☐ |
| 6 | Аудит покрывает все изменяющие действия | ☐ |
| 7 | Индексы покрывают все фильтры реестра | ☐ |

### В.2. Безопасность

| № | Проверка | Готово |
|---|---|---|
| 8 | Каждый эндпоинт имеет проверку права | ☐ |
| 9 | Скоуп вычисляется на сервере и не принимается от клиента | ☐ |
| 10 | Ограничения пересекаются, а не перезаписывают друг друга | ☐ |
| 11 | Токены можно отозвать; смена роли действует без перелогина | ☐ |
| 12 | Загрузка файлов защищена от path traversal и подмены типа | ☐ |
| 13 | Секреты отсутствуют в клиентском бандле | ☐ |
| 14 | Сообщения об ошибках не раскрывают внутренние детали | ☐ |

### В.3. Архитектура и качество

| № | Проверка | Готово |
|---|---|---|
| 15 | Границы FSD проверяются линтером, а не только ревью | ☐ |
| 16 | Нет мёртвых зависимостей и мёртвых модулей | ☐ |
| 17 | Миграции версионированы, повторный запуск безопасен | ☐ |
| 18 | Нет доменных «лечений данных» при старте | ☐ |
| 19 | Конфигурация валидируется единой схемой, библиотеки не вызывают `process.exit` | ☐ |
| 20 | Есть `/healthz`, `/readyz`, `/version`, корректное завершение | ☐ |
| 21 | Все обращения к серверу идут через единый клиент | ☐ |
| 22 | Токены дизайна, проверка хардкода и контракта тем работают в CI | ☐ |
| 23 | Покрытие тестами не ниже порогов, ключевые инварианты покрыты | ☐ |

### В.4. Эксплуатация

| № | Проверка | Готово |
|---|---|---|
| 24 | Бэкап БД и файлов настроен и проверен восстановлением | ☐ |
| 25 | Логи с `requestId`, ротация, отсутствие секретов | ☐ |
| 26 | Развёртывание по инструкции выполняется с нуля | ☐ |
| 27 | Обновление и откат проверены на стенде | ☐ |
| 28 | Мониторинг готовности настроен | ☐ |
| 29 | Руководство пользователя и администратора готовы | ☐ |

### В.5. Соответствие целям

| № | Цель | Как проверяется | Готово |
|---|---|---|---|
| Ц1 | Единая точка правды | Вся документация ведётся в системе, дублей в файловых хранилищах нет | ☐ |
| Ц2 | Быстрый поиск | Замер: поиск ≤ 30 с, выдача ≤ 1 с | ☐ |
| Ц3 | Контроль сроков | 100 % действующих имеют срок; просрочка видна | ☐ |
| Ц4 | Нет устаревших | У отменённых указан заменяющий; предупреждение видно | ☐ |
| Ц5 | Разграничение | Проверка по каждой роли: нет права → 403 | ☐ |
| Ц6 | Меньше ручной работы | Реестр и карточка выгружаются без ручной сборки | ☐ |
| Ц7 | Настольное приложение | Установлено на АРМ, работает без браузера | ☐ |

## Приложение Г. Сводка отличий от прототипа

Для быстрой ориентации — что изменилось по сравнению с InspectionList и почему.

| Область | Прототип | KEEPER | Причина |
|---|---|---|---|
| Тенант | База данных на филиал | Одна база, скоуп по подразделению и разделу | Единая картотека организации |
| Ограничения пользователя | Персональные ограничения перезаписывались филиальными (не работали) | Пересечение ограничений, разные поля | Дефект модели доступа |
| Токены | JWT 8 часов без отзыва | Access 30 мин + refresh 14 дней + `TOKEN_VERSION` | Безопасность и управляемость |
| 401 | Очистка хранилища и перезагрузка | Прозрачный refresh | Не терять состояние |
| Офлайн-запись | Отдельный «офлайн-листок», только создание | Черновики с идемпотентностью и оптимистичной блокировкой | Не терять данные и не перезаписывать молча |
| Офлайн-хранилище | `localStorage` без квоты и транзакций | IndexedDB (Dexie) | Надёжность |
| Обнаружение конфликта | Last-write-wins | 409 + диалог выбора | Регулируемые данные |
| Синхронизация | Права только `defects.create`, удаления без проверки | Права по каждой сущности | Обход модели прав |
| Файлы | Подсистемы не было | `FileStorage` + SHA-256 + квоты | Требование З2 |
| Поиск | По названию линии и виду дефекта | Полноценный: номер, название, аннотация, теги, раздел, фасеты | Требование З4 |
| Статусы | `active/archived/draft/pending` без правил | Машина состояний с проверкой переходов | Требование З6 |
| Пересмотры | Сроки устранения дефектов | Отдельная сущность с очередью и трендами | Требование З5 |
| Экспорт | ExcelJS на клиенте | На сервере, потоком, с аудитом | Вес бандла, воспроизводимость |
| Печать | Стили без вызова печати | Явный сценарий и печатные компоненты | Функция не работала |
| Миграции | Доменные патчи при каждом старте | Версионированный мигратор | Управляемость |
| Конфигурация | Размазана, `process.exit` в библиотеках | Единая zod-схема | Тестируемость |
| Удаление | Немедленное, с каскадом | Корзина + безвозвратное удаление с аудитом | Сохранность |
| Аудит | Отсутствовал | `AUDIT_LOG` с фильтрами и сроком хранения | Требование к регулируемым данным |
| Настольная версия | Capacitor/Android | Electron/Windows | Требование «настольное приложение» |
