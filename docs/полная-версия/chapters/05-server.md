# 5. Серверная архитектура

## 5.1. Структура серверного проекта

```
server/
  index.js                 точка входа: конвейер middleware, статика, SPA-fallback, старт/стоп
  lib/
    config.js              единая zod-схема конфигурации; экспорт типизированного объекта
    logger.js              pino + request-id, уровни, редукция чувствительных полей
    db.js                  пулы по скоупу, AsyncLocalStorage, query/execute/queryOne/queryPage/withTransaction
    migrator.js            версионированные миграции, журнал SCHEMA_MIGRATIONS
    bootstrap.js           первичное заполнение справочников, создание администратора
    auth.js                JWT, refresh, bcrypt, middleware-гарды, стратегии входа
    permissions.js         реестр прав, права ролей, кэш, requirePermission
    scope.js               расчёт эффективного скоупа, canAccess*, scopeWhere
    search.js              денормализация, токенизация, сборка фасетных условий
    files.js               приём, валидация, SHA-256, раскладка, выдача, квоты
    exporter.js            XLSX потоком, печатные формы
    audit.js               запись и чтение журнала действий
    validate.js            обёртки zod для тела/query/params, единый формат ошибки
    httpError.js           класс ошибки с кодом, статусом и машиночитаемым code
  routes/
    auth.js                /login, /refresh, /logout, /me, /changePassword
    users.js               CRUD пользователей, сброс пароля, ограничения
    permissions.js         /permissions/me, /rolePermissions
    documents.js           картотека: список, карточка, создание, правка, статусы, история
    versions.js            версии документа
    files.js               приём и выдача файлов
    reviews.js             журнал и очередь пересмотров
    reference.js           справочники (чтение + администрирование)
    search.js              поиск и автодополнение
    stats.js               агрегаты для дашборда
    exportRoutes.js        выгрузка реестра и карточки
    sync.js                дельты и приём очереди черновиков
    health.js              /healthz, /readyz, /version
  middleware/
    requestId.js           генерация/проброс X-Request-Id
    security.js            защитные заголовки, CORS-allowlist
    bodyLimits.js          лимиты тела по типам маршрутов
    requireAuth.js         слой 1–2
    blockReadOnly.js       слой 4
    blockUntilPasswordChanged.js  слой 3
    auditWrites.js         автоматическая запись в аудит изменяющих методов
    notFoundApi.js         404 JSON для /api/*
    errorHandler.js        централизованный маппинг ошибок
  scripts/
    migrate.js             применение миграций вручную
    fix-*.js               разовые исправления данных (не на старте!)
    reindex-search.js      перестройка SEARCH_TEXT/SEARCH_TOKENS
    verify-files.js        проверка SHA-256 файлового хранилища
  seed/
    sections.json          разделы (первичное заполнение)
    docTypes.json          виды документов
    divisions.json         подразделения
    reviewPeriods.json     допустимые периодичности пересмотра
  package.json
```

Правила: библиотека не вызывает `process.exit()` и не имеет побочных эффектов на импорте; любая запись в БД — только через `db.js`; роуты не содержат SQL-строк за пределами явного маппинга полей.

## 5.2. Порядок middleware

Порядок критичен и зафиксирован. Изменение порядка — архитектурное решение, требующее записи в ADR.

| № | Middleware | Назначение | Что делает при отказе |
|---|---|---|---|
| 1 | `trust proxy` (при `KEEPER_TRUST_PROXY=1`) | Корректный IP за обратным прокси | — |
| 2 | `requestId` | `X-Request-Id` в запрос, ответ и логи | — |
| 3 | `pino-http` | Структурный лог запроса (метод, путь, статус, длительность) | — |
| 4 | Ограничение по адресу источника (при заданном `ALLOWED_CLIENTS`) | Разрешить только указанные подсети | 403 без тела |
| 5 | `security` | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, HSTS (при HTTPS), CSP, CORS-allowlist | — |
| 6 | `bodyLimits` | JSON — 1 МБ; маршруты файлов — лимит из `FILES_MAX_SIZE` | 413 |
| 7 | `express.static(dist)` | JS/CSS/шрифты/иконки **до** аутентификации | — |
| 8 | `authMiddleware` | Разбор access-токена, загрузка признаков пользователя, слой 1–2 | 401 при невалидном токене |
| 9 | `scopeMiddleware` | Расчёт скоупа в ALS-контекст + `req.userSections` / `req.effectiveSections` | — |
| 10 | `requireAuth` для `/api/*` | Слой 1 для всего API | 401 JSON |
| 11 | `blockReadOnlyWrites` | Слой 4 (наблюдатель) | 403 `READ_ONLY_MODE` |
| 12 | `blockUntilPasswordChanged` | Слой 3 | 403 `PASSWORD_CHANGE_REQUIRED` |
| 13 | `blockInactiveUser` | Слой 2: `IS_ACTIVE = 0` — отказ на любом шаге | 403 `FORBIDDEN` |
| 14 | `auditWrites` | Пишет факт изменяющего запроса в аудит (после успеха) | — |
| 15 | Роутеры `/api/v1/*` | Прикладная логика + `requirePermission` + скоуп | 4xx по существу |
| 16 | `notFoundApi` | Неизвестный `/api/*` → 404 JSON | 404 `NOT_FOUND` |
| 17 | SPA-fallback | Неизвестный GET вне `/api` → `index.html` | 200 HTML |
| 18 | `errorHandler` | Единый маппинг ошибок, request-id в теле | 500 `INTERNAL` |

Два изменения против прототипа:

- **API вынесено под префикс `/api/v1`.** В прототипе API и SPA жили в одном пространстве путей, из-за чего неизвестный GET на `/api/...` отдавал `index.html` с кодом 200. Теперь fallback срабатывает только вне `/api`, а `/api/*` всегда отвечает JSON.
- **Список публичных путей строится из одного места.** Вместо ручного массива префиксов (`API_PREFIXES` в прототипе, который рассинхронизировался с роутерами) используется групповое монтирование: `app.use('/api/v1', requireAuth, apiRouter)`, а публичный только `authRouter` (`/login`, `/refresh`).

## 5.3. Конфигурация

Все переменные описаны в одном месте (`server/lib/config.js`) одной zod-схемой. Ошибка конфигурации — одна понятная запись в лог и код возврата 1 **в точке входа**, не в библиотеке.

| Переменная | Тип | Обязательна | По умолчанию | Смысл |
|---|---|---|---|---|
| `KEEPER_MODE` | `development` \| `production` | да | — | Режим работы. Заменяет зависимость от `NODE_ENV` (это был дефект И5) |
| `PORT` | int | нет | 8443 | Порт сервера приложения |
| `BIND_HOST` | ip | нет | 0.0.0.0 | Интерфейс прослушивания |
| `PUBLIC_URL` | url | в production | — | Внешний адрес (для ссылок в письмах/логах) |
| `ALLOWED_CLIENTS` | список CIDR | нет | — | Разрешённые подсети клиентов |
| `ALLOWED_ORIGINS` | список origin | нет | совпадает с `PUBLIC_URL` | CORS-allowlist (в прототипе переменная была документацией, но не кодом) |
| `FB_HOST` | host | нет | 127.0.0.1 | Адрес Firebird |
| `FB_PORT` | int | нет | 3050 | Порт Firebird |
| `FB_DATABASE` | path | да | — | Файл БД картотеки |
| `FB_DATABASE_USERS` | path | нет | = `FB_DATABASE` | Файл БД учёток (если нужен отдельный) |
| `FB_USER`, `FB_PASSWORD` | строки | да | — | Учётная запись СУБД (служебная, не пользовательская) |
| `FB_POOL_SIZE` | int | нет | 10 | Размер пула на скоуп |
| `FB_QUERY_TIMEOUT_MS` | int | нет | 15000 | Таймаут запроса |
| `JWT_SECRET` | строка ≥ 32 | да | — | Ключ подписи access-токена |
| `JWT_ACCESS_TTL` | длительность | нет | 30m | Срок access-токена |
| `REFRESH_SECRET` | строка ≥ 32 | да | — | Ключ подписи refresh-токена (отдельный!) |
| `REFRESH_TTL` | длительность | нет | 14d | Срок refresh-токена |
| `BCRYPT_ROUNDS` | int 10–14 | нет | 12 | Стоимость хеширования |
| `LOGIN_RATE_LIMIT` | «N/минут» | нет | 5/15m | Лимит попыток входа на IP+логин |
| `ACCOUNT_LOCK_THRESHOLD` | int | нет | 10 | Неудачных попыток до блокировки аккаунта |
| `FILES_ROOT` | path | да | — | Корень файлового хранилища |
| `FILES_MAX_SIZE` | размер | нет | 50mb | Максимальный размер одного файла |
| `FILES_ALLOWED_EXT` | список | нет | pdf,docx,xlsx,… | Разрешённые расширения |
| `FILES_ALLOWED_MIME` | список | нет | по расширениям | Разрешённые MIME (проверка по содержимому) |
| `FILES_QUOTA_GB` | int | нет | 500 | Общая квота хранилища (предупреждение при 80 %) |
| `EXPORT_MAX_ROWS` | int | нет | 50000 | Предел строк выгрузки |
| `SEARCH_MODE` | `containing` \| `tokens` | нет | `tokens` | Стратегия поиска (п. 6.5) |
| `AUDIT_RETENTION_DAYS` | int | нет | 1825 | Срок хранения аудита |
| `LOG_LEVEL` | уровень | нет | info | Уровень логов |
| `LOG_FILE` | path | нет | — | Файл лога (иначе stdout) |

Правила: секреты никогда не имеют значения по умолчанию и никогда не попадают в клиентский бандл; в production обязательны `JWT_SECRET`, `REFRESH_SECRET` (разные значения) длиной ≥ 32 символа; попытка запуска с `KEEPER_MODE=development` и одновременно `ALLOWED_ORIGINS=*` в production отклоняется.

## 5.4. Слой доступа к данным

### 5.4.1. Пул и контекст

Механизм наследуется от прототипа (А3, А4) с исправлением fail-open.

```
config ──► db.js
             │
             ├── pools: Map<scopeKey, Pool>          (Firebird.pool(FB_POOL_SIZE, opts))
             │      'main' → FB_DATABASE
             │
             ├── dbContext = new AsyncLocalStorage()  ({ scopeKey })
             │
             └── API:  query(sql, params, scopeKey?)
                       execute(sql, params, scopeKey?)
                       queryOne(sql, params, scopeKey?)
                       queryPage(sql, countSql, params, page, limit, scopeKey?)
                       withTransaction(fn, scopeKey?)
```

| Правило | Реализация |
|---|---|
| Скоуп по умолчанию — **закрытый**, а не открытый | Если контекст не установлен, `currentPool()` бросает `NoScopeContextError`, а не уходит молча в общую базу (в прототипе было наоборот) |
| Явный скоуп — только escape-hatch для админских операций | `query(..., 'main')` допустим в `migrator.js`, `bootstrap.js`, `routes/users.js`; в остальных местах — нет |
| Каждый запрос под таймаутом | `FB_QUERY_TIMEOUT_MS`, при превышении — `TimeoutError` с кодом 503 |
| Соединение всегда возвращается в пул | `finally { db.detach() }`; при исключении в `fn` транзакция откатывается и соединение освобождается |
| `lowercase_keys: true` | Колонки приходят в `lower_snake_case`; преобразование в camelCase — единственная функция `toX()` на ресурс |

### 5.4.2. Пагинация

Единый контракт: `?_page=1&_limit=50` (максимум 200), ответ — массив, заголовки `X-Total-Count` и `X-Page-Count`. `queryPage` выполняет `SELECT COUNT(*)` и `SELECT FIRST ? SKIP ?` в одном соединении. Без параметров пагинации список отдаёт первые 200 записей и **не** «тихо всё» (в прототипе отсутствие `_limit` означало полный дамп).

### 5.4.3. Транзакции

`withTransaction` — обязательная обёртка для любой операции, меняющей более одной строки: утверждение версии, закрытие пересмотра, смена статуса с каскадом, приём пачки синхронизации, удаление документа с файлами. Уровень изоляции — `READ_COMMITTED` (как в прототипе), при конфликте обновления — повтор не более 2 раз.

### 5.4.4. Формат возвращаемых данных

| Слой | Формат |
|---|---|
| Строка БД | `{ id, reg_number, title, section_id, … }` |
| DTO API | `{ id, regNumber, title, section: {id, name}, tags: [{id,name}], status, … }` |
| Клиент | Тип из `entities/Document/model/types.ts`, совпадает с DTO |

Денормализация (названия разделов, тегов, подразделений) добавляется к карточке одним JOIN-запросом, а не N+1-запросами (дефект, замеченный в прототипе при обогащении дефектов).

## 5.5. Ошибки и их коды

Единый формат тела ошибки:

```json
{
  "error": "Документ не найден",
  "code": "DOCUMENT_NOT_FOUND",
  "requestId": "01J9Z8Y6Q3",
  "details": [{ "field": "regNumber", "message": "Обязательное поле" }]
}
```

| HTTP | `code` | Когда |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Тело/параметры не прошли zod-схему |
| 400 | `RULE_VIOLATION` | Нарушено доменное правило (например, правка утверждённой версии) |
| 401 | `UNAUTHENTICATED` | Нет или истёк access-токен |
| 401 | `INVALID_CREDENTIALS` | Неверная пара логин/пароль |
| 403 | `FORBIDDEN` | Нет права роли (`details.permission`) |
| 403 | `READ_ONLY_MODE` | Роль «наблюдатель» |
| 403 | `PASSWORD_CHANGE_REQUIRED` | Временный пароль не сменён |
| 403 | `ACCOUNT_LOCKED` | Превышено число неудачных попыток |
| 404 | `DOCUMENT_NOT_FOUND`, `VERSION_NOT_FOUND`, `FILE_NOT_FOUND` | Объект отсутствует или вне скоупа |
| 409 | `DUPLICATE_REG_NUMBER` | Регистрационный номер уже занят (в ответе — `existing`) |
| 409 | `VERSION_CONFLICT` | `ROW_VERSION` не совпала (в ответе — `current`) |
| 409 | `STATUS_TRANSITION_FORBIDDEN` | Переход статуса запрещён правилами |
| 413 | `PAYLOAD_TOO_LARGE` | Тело или файл больше лимита |
| 415 | `UNSUPPORTED_FILE_TYPE` | Расширение/MIME не разрешены |
| 422 | `FILE_CHECKSUM_MISMATCH` | SHA-256 принятого файла не совпал |
| 429 | `RATE_LIMITED` | Сработал лимит попыток |
| 503 | `DB_UNAVAILABLE`, `DB_TIMEOUT` | Проблема с СУБД |
| 500 | `INTERNAL` | Всё остальное; подробности только в логе |

Клиент не парсит текст сообщения — только `code`. Это позволяет менять формулировки без поломки интерфейса.

## 5.6. Логирование

| Что | Как |
|---|---|
| Формат | JSON-строка (pino), в development — human-readable |
| Обязательные поля | `time`, `level`, `requestId`, `userId`, `method`, `path`, `status`, `durationMs` |
| Чувствительные данные | Пароли, токены, содержимое файлов и `Authorization`-заголовок редактируются (`[REDACTED]`) на уровне сериализатора |
| Куда | stdout (перехватывается службой/PM2) или `LOG_FILE` |
| Ротация | На уровне ОС/PM2 (logrotate-эквивалент); размер и число файлов задаются политикой |
| Что не логируется | Тела запросов целиком (кроме ошибок валидации в усечённом виде), содержимое файлов |

## 5.7. Миграции базы данных

Версионированный мигратор вместо «доменных патчей при старте».

```
db/migrations/
  001_init.sql                 таблицы, индексы, генераторы
  002_seed_reference.sql       первичные справочники (разделы, виды, подразделения)
  003_search.sql               SEARCH_TEXT, SEARCH_TOKENS, индексы
  004_audit.sql                AUDIT_LOG + индексы
  005_versions_lifecycle.sql   состояния версий, IS_CURRENT
  006_reviews.sql              журнал пересмотров
  007_files.sql                DOC_FILES, квоты
  008_sync.sql                 tombstones, ROW_VERSION
  009_permissions.sql          ROLE_PERMISSIONS + значения по умолчанию
```

| Правило | Реализация |
|---|---|
| Журнал | Таблица `SCHEMA_MIGRATIONS(VERSION INTEGER PK, NAME VARCHAR(200), APPLIED_AT TIMESTAMP, CHECKSUM VARCHAR(64), DURATION_MS INTEGER)` |
| Идемпотентность | Миграция применяется, если её версии нет в журнале; повторный запуск ничего не делает |
| Целостность | Перед применением считается SHA-256 файла миграции; изменение уже применённой миграции — ошибка запуска |
| Транзакционность | Каждая миграция применяется в одной транзакции (DDL Firebird допускает `ALTER TABLE` в транзакции) |
| Режимы | Автоматически при старте (по умолчанию `MIGRATE_ON_START=1` в development, `0` в production) и вручную `node server/scripts/migrate.js` |
| Перед применением | Автоматический `gbak`-бэкап в `backup/pre-migrate-<версия>-<время>.fbk` |
| Откат | Миграции содержат раздел `-- DOWN`; автоматического отката нет (по политике — восстановление из бэкапа), но раздел документирует, что нужно сделать |

Доменных «лечений данных» на старте нет. Разовые исправления — отдельные скрипты `scripts/fix-*.js`, запускаемые человеком и пишущие в `SCHEMA_MIGRATIONS` свою запись, чтобы не примениться дважды.

## 5.8. Порядок запуска

| № | Действие | При ошибке |
|---|---|---|
| 1 | Чтение и валидация конфигурации (zod) | Лог с перечнем проблем → код 1 |
| 2 | Инициализация логгера | Код 1 |
| 3 | Проверка доступности каталогов `FILES_ROOT`, `logs`, `backup` (создание при необходимости, проверка записи) | Код 1 |
| 4 | Подключение к СУБД: `SELECT 1 FROM RDB$DATABASE` по каждой БД конфигурации | Код 1 с указанием БД |
| 5 | Применение миграций (если разрешено) | Код 1; бэкап уже снят |
| 6 | Загрузка реестра прав и кэша `ROLE_PERMISSIONS` | Код 1 |
| 7 | Построение карты скоупов (подразделения → разделы) | Код 1 |
| 8 | Проверка наличия системного администратора; создание при отсутствии (пароль — в лог один раз) | Код 1 |
| 9 | `listen(PORT, BIND_HOST)`; вывод адресов, версии, режима | Код 1 |
| 10 | Запуск планировщика внутренних задач (обновление признака «просрочен», пересчёт статистики) | Лог WARN, работа продолжается |

В отличие от прототипа, шаг 4 разделён на «БД конфигурации» и «БД учёток»: если `FB_DATABASE_USERS` не задана, учётки живут в основной БД.

## 5.9. Корректное завершение

```
SIGINT / SIGTERM
  → прекращается приём новых соединений (server.close())
  → ожидание активных запросов до 15 с
  → закрытие пулов Firebird (pool.destroy())
  → закрытие файловых потоков
  → сброс буферов лога
  → код 0
При превышении 15 с → принудительное завершение с кодом 1 и записью в лог
```

Дополнительно: обработчик `uncaughtException`/`unhandledRejection` пишет лог с полным стеком и завершает процесс с кодом 1 (без попытки продолжить работу в неопределённом состоянии).

## 5.10. Проверка работоспособности

| Эндпоинт | Назначение | Ответ |
|---|---|---|
| `GET /healthz` | Процесс жив | `200 {"status":"ok","uptimeSec":…}` |
| `GET /readyz` | Готов принимать запросы | `200` если СУБД отвечает и файловое хранилище доступно на запись; иначе `503` с перечнем неисправных зависимостей |
| `GET /version` | Версия сборки | `{"version":"1.0.0","build":"<git-sha>","builtAt":"…","apiVersion":"v1"}` |

`/readyz` не требует аутентификации, но доступен только из `ALLOWED_CLIENTS`. Мониторинг предприятия опрашивает `/readyz` раз в минуту.

## 5.11. Защитные заголовки

| Заголовок | Значение |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Strict-Transport-Security` | `max-age=31536000` (только при HTTPS) |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |
| `Cache-Control` для API | `no-store` |
| CORS | Только origin из `ALLOWED_ORIGINS`; `Access-Control-Allow-Credentials: true` — лишь для своего origin |

Отличие от прототипа: CSP больше не содержит `unsafe-eval`, а `unsafe-inline` остаётся только для стилей (это цена SCSS-модулей и inline CSS-переменных; вынос в nonce-стратегию — вторая очередь).
