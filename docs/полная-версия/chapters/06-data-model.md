# 6. Модель данных

## 6.1. Обзор

Две базы данных:

- **`keeper.fdb`** — картотека: документы, версии, файлы, пересмотры, справочники, аудит.
- **`users.fdb`** — учётные записи, права ролей, разграничения, refresh-токены. С картотекой не связана внешними ключами (как в прототипе это было сделано для базы пользователей).

Разделение сохраняется, потому что оно даёт независимый бэкап и независимую ротацию учётных данных. Если заказчик предпочитает одну БД, `FB_DATABASE_USERS` просто указывает на `keeper.fdb` — схема допускает совмещение (все таблицы имеют уникальные имена).

Классификация таблиц:

| Группа | Таблицы | Характер изменений |
|---|---|---|
| Справочники | `DIVISIONS`, `SECTIONS`, `DOC_TYPES`, `TAGS`, `REVIEW_PERIODS` | Редко, администратором |
| Картотека | `DOCUMENTS`, `DOC_VERSIONS`, `DOC_FILES`, `DOC_REVIEWS`, `DOC_TAGS`, `DOC_LINKS` | Постоянно |
| Поиск | `SEARCH_TOKENS` | Перестраивается по триггеру/сервису |
| Служебные | `AUDIT_LOG`, `SYNC_DELETIONS`, `SCHEMA_MIGRATIONS` | Постоянно |
| Учётки | `USERS`, `ROLE_PERMISSIONS`, `USER_ALLOWED_SECTIONS`, `USER_ALLOWED_DIVISIONS`, `REFRESH_TOKENS` | Редко/периодически |

## 6.2. ER-диаграмма

```mermaid
erDiagram
  DIVISIONS ||--o{ DOCUMENTS : "владелец"
  SECTIONS  ||--o{ DOCUMENTS : "раздел"
  SECTIONS  ||--o{ SECTIONS  : "parent"
  DOC_TYPES ||--o{ DOCUMENTS : "вид"
  REVIEW_PERIODS ||--o{ DOCUMENTS : "периодичность"
  DOCUMENTS ||--o{ DOC_VERSIONS : "версии"
  DOCUMENTS ||--o{ DOC_FILES    : "вложения"
  DOC_VERSIONS ||--o{ DOC_FILES : "файлы версии"
  DOCUMENTS ||--o{ DOC_REVIEWS  : "пересмотры"
  DOCUMENTS ||--o{ DOC_TAGS     : "теги"
  TAGS      ||--o{ DOC_TAGS     : ""
  DOCUMENTS ||--o{ DOC_LINKS    : "связи"
  DOCUMENTS ||--o{ SEARCH_TOKENS: "поиск"
  USERS     ||--o{ DOCUMENTS    : "ответственный"
  USERS     ||--o{ ROLE_PERMISSIONS : "роль"
  USERS     ||--o{ USER_ALLOWED_SECTIONS : ""
  USERS     ||--o{ REFRESH_TOKENS : ""
```

Текстовая схема связей:

```
DIVISIONS 1───N DOCUMENTS N───1 SECTIONS (иерархия parent_id)
                        N───1 DOC_TYPES
                        N───1 REVIEW_PERIODS
                        N───1 USERS (responsible_id)
                        1───N DOC_VERSIONS 1───N DOC_FILES
                        1───N DOC_FILES (вложения карточки без версии, напр. скан подписи)
                        1───N DOC_REVIEWS
                        N───N TAGS  (через DOC_TAGS)
                        N───N DOCUMENTS (через DOC_LINKS: replaces / supplements / see_also)
                        1───N SEARCH_TOKENS
```

## 6.3. Справочники

```sql
CREATE TABLE DIVISIONS (
  ID          INTEGER      NOT NULL,
  CODE        VARCHAR(20)  NOT NULL,
  NAME        VARCHAR(200) NOT NULL,
  IS_ACTIVE   SMALLINT     DEFAULT 1 NOT NULL,
  SORT_ORDER  INTEGER      DEFAULT 100 NOT NULL,
  CONSTRAINT PK_DIVISIONS PRIMARY KEY (ID),
  CONSTRAINT UQ_DIVISIONS_CODE UNIQUE (CODE),
  CONSTRAINT CK_DIVISIONS_ACTIVE CHECK (IS_ACTIVE IN (0, 1))
);

CREATE TABLE SECTIONS (
  ID          INTEGER      NOT NULL,
  PARENT_ID   INTEGER,
  CODE        VARCHAR(30)  NOT NULL,      -- «01», «01.02», «01.02.03»
  NAME        VARCHAR(300) NOT NULL,
  LEVEL_NO    SMALLINT     DEFAULT 1 NOT NULL,  -- 1..3
  PATH        VARCHAR(400) NOT NULL,      -- материализованный путь «01/01.02», для отборов по поддереву
  IS_ACTIVE   SMALLINT     DEFAULT 1 NOT NULL,
  SORT_ORDER  INTEGER      DEFAULT 100 NOT NULL,
  CONSTRAINT PK_SECTIONS PRIMARY KEY (ID),
  CONSTRAINT UQ_SECTIONS_CODE UNIQUE (CODE),
  CONSTRAINT FK_SECTIONS_PARENT FOREIGN KEY (PARENT_ID) REFERENCES SECTIONS (ID),
  CONSTRAINT CK_SECTIONS_LEVEL CHECK (LEVEL_NO BETWEEN 1 AND 3)
);

CREATE TABLE DOC_TYPES (
  ID          INTEGER      NOT NULL,
  CODE        VARCHAR(20)  NOT NULL,      -- STD, REG, INSTR, POL, ORDER, METHOD, FORM
  NAME        VARCHAR(200) NOT NULL,
  IS_ACTIVE   SMALLINT     DEFAULT 1 NOT NULL,
  SORT_ORDER  INTEGER      DEFAULT 100 NOT NULL,
  CONSTRAINT PK_DOC_TYPES PRIMARY KEY (ID),
  CONSTRAINT UQ_DOC_TYPES_CODE UNIQUE (CODE)
);

CREATE TABLE TAGS (
  ID          INTEGER      NOT NULL,
  NAME        VARCHAR(100) NOT NULL,
  NORM_NAME   VARCHAR(100) NOT NULL,      -- нижний регистр, без пробелов по краям — для дедупликации
  USAGE_COUNT INTEGER      DEFAULT 0 NOT NULL,
  CREATED_AT  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT PK_TAGS PRIMARY KEY (ID),
  CONSTRAINT UQ_TAGS_NORM UNIQUE (NORM_NAME)
);

CREATE TABLE REVIEW_PERIODS (
  MONTHS      SMALLINT     NOT NULL,      -- 12, 24, 36, 60
  NAME        VARCHAR(50)  NOT NULL,      -- «Ежегодно», «Раз в 2 года»…
  CONSTRAINT PK_REVIEW_PERIODS PRIMARY KEY (MONTHS)
);
```

Обоснование решений:

| Решение | Почему |
|---|---|
| `SECTIONS.PATH` (материализованный путь) | Позволяет отобрать «весь раздел с подразделами» одним `LIKE '01/01.02%'` без рекурсивного CTE (Firebird 3 не имеет рекурсивных CTE) |
| Глубина разделов ≤ 3 | Проверено практикой: больше уровней не используется для поиска, только усложняет навигацию |
| `TAGS.NORM_NAME` | Дедупликация тегов нечувствительна к регистру и «ё/е» — нормализация на сервере |
| `USAGE_COUNT` | Сортировка облака тегов без `COUNT(*)` по связи при каждом запросе |
| `REVIEW_PERIODS` как справочник | Ограничение `CHECK` на периодичности; админ видит список допустимых значений |

## 6.4. Картотека документов

```sql
CREATE TABLE DOCUMENTS (
  ID                  INTEGER       NOT NULL,
  REG_NUMBER          VARCHAR(50)   NOT NULL,   -- регистрационный номер, уникален
  TITLE               VARCHAR(500)  NOT NULL,   -- наименование
  SHORT_TITLE         VARCHAR(200),
  ANNOTATION          VARCHAR(4000),            -- назначение / краткое содержание
  SECTION_ID          INTEGER       NOT NULL,
  DOC_TYPE_ID         INTEGER       NOT NULL,
  DIVISION_ID         INTEGER       NOT NULL,   -- подразделение-владелец
  STATUS              VARCHAR(20)   DEFAULT 'PROJECT' NOT NULL,
  DOC_DATE            DATE,                     -- дата утверждения
  EFFECTIVE_DATE      DATE,                     -- дата введения в действие
  REVIEW_PERIOD_MONTHS SMALLINT,                -- периодичность (NULL = пересмотр не планируется)
  LAST_REVIEW_DATE    DATE,                     -- дата последнего закрытого пересмотра
  NEXT_REVIEW_DATE    DATE,                     -- плановый срок пересмотра
  RESPONSIBLE_ID      VARCHAR(50),              -- ответственный редактор (ID из users.fdb)
  CURRENT_VERSION_ID  INTEGER,                  -- актуальная версия
  KEYWORDS            VARCHAR(1000),            -- ключевые слова через «;»
  NOTES               VARCHAR(2000),
  ROW_VERSION         INTEGER       DEFAULT 1 NOT NULL,
  IS_DELETED          SMALLINT      DEFAULT 0 NOT NULL,  -- 1 = в корзине (безвозвратное удаление отдельно)
  CREATED_BY          VARCHAR(200)  NOT NULL,
  CREATED_AT          TIMESTAMP     DEFAULT CURRENT_TIMESTAMP NOT NULL,
  UPDATED_BY          VARCHAR(200),
  UPDATED_AT          TIMESTAMP,
  CONSTRAINT PK_DOCUMENTS PRIMARY KEY (ID),
  CONSTRAINT UQ_DOCUMENTS_REG UNIQUE (REG_NUMBER),
  CONSTRAINT FK_DOC_SECTION  FOREIGN KEY (SECTION_ID)     REFERENCES SECTIONS (ID),
  CONSTRAINT FK_DOC_TYPE     FOREIGN KEY (DOC_TYPE_ID)    REFERENCES DOC_TYPES (ID),
  CONSTRAINT FK_DOC_DIVISION FOREIGN KEY (DIVISION_ID)    REFERENCES DIVISIONS (ID),
  CONSTRAINT FK_DOC_PERIOD   FOREIGN KEY (REVIEW_PERIOD_MONTHS) REFERENCES REVIEW_PERIODS (MONTHS),
  CONSTRAINT CK_DOC_STATUS CHECK (STATUS IN ('PROJECT', 'ACTIVE', 'REVIEW', 'CANCELLED')),
  CONSTRAINT CK_DOC_DELETED CHECK (IS_DELETED IN (0, 1)),
  CONSTRAINT CK_DOC_VERSION_POS CHECK (ROW_VERSION >= 1)
);

CREATE TABLE DOC_VERSIONS (
  ID              INTEGER       NOT NULL,
  DOCUMENT_ID     INTEGER       NOT NULL,
  VERSION_NO      VARCHAR(20)   NOT NULL,   -- «1.0», «1.1», «2.0»
  VERSION_DATE    DATE          NOT NULL,
  STATE           VARCHAR(20)   DEFAULT 'DRAFT' NOT NULL,
  CHANGE_SUMMARY  VARCHAR(2000),            -- что изменилось относительно предыдущей
  AUTHOR_ID       VARCHAR(50),
  AUTHOR_NAME     VARCHAR(200)  NOT NULL,
  APPROVED_BY     VARCHAR(200),
  APPROVED_AT     TIMESTAMP,
  IS_CURRENT      SMALLINT      DEFAULT 0 NOT NULL,
  CREATED_AT      TIMESTAMP     DEFAULT CURRENT_TIMESTAMP NOT NULL,
  UPDATED_AT      TIMESTAMP,
  CONSTRAINT PK_DOC_VERSIONS PRIMARY KEY (ID),
  CONSTRAINT UQ_DOC_VERSION_NO UNIQUE (DOCUMENT_ID, VERSION_NO),
  CONSTRAINT FK_VERSION_DOC FOREIGN KEY (DOCUMENT_ID) REFERENCES DOCUMENTS (ID) ON DELETE CASCADE,
  CONSTRAINT CK_VERSION_STATE CHECK (STATE IN ('DRAFT', 'ON_APPROVAL', 'APPROVED', 'SUPERSEDED')),
  CONSTRAINT CK_VERSION_CURRENT CHECK (IS_CURRENT IN (0, 1))
);

CREATE TABLE DOC_FILES (
  ID             INTEGER       NOT NULL,
  DOCUMENT_ID    INTEGER       NOT NULL,
  VERSION_ID     INTEGER,                   -- NULL = вложение карточки вне версии
  KIND           VARCHAR(20)   DEFAULT 'MAIN' NOT NULL,
  ORIGINAL_NAME  VARCHAR(255)  NOT NULL,
  STORED_PATH    VARCHAR(500)  NOT NULL,    -- относительный путь внутри FILES_ROOT
  MIME           VARCHAR(120)  NOT NULL,
  SIZE_BYTES     BIGINT        NOT NULL,
  SHA256         VARCHAR(64)   NOT NULL,
  UPLOADED_BY    VARCHAR(200)  NOT NULL,
  UPLOADED_AT    TIMESTAMP     DEFAULT CURRENT_TIMESTAMP NOT NULL,
  IS_DELETED     SMALLINT      DEFAULT 0 NOT NULL,
  CONSTRAINT PK_DOC_FILES PRIMARY KEY (ID),
  CONSTRAINT FK_FILE_DOC     FOREIGN KEY (DOCUMENT_ID) REFERENCES DOCUMENTS (ID) ON DELETE CASCADE,
  CONSTRAINT FK_FILE_VERSION FOREIGN KEY (VERSION_ID)  REFERENCES DOC_VERSIONS (ID) ON DELETE CASCADE,
  CONSTRAINT CK_FILE_KIND    CHECK (KIND IN ('MAIN', 'APPENDIX', 'SIGN', 'OTHER')),
  CONSTRAINT CK_FILE_SIZE    CHECK (SIZE_BYTES > 0)
);

CREATE TABLE DOC_REVIEWS (
  ID                 INTEGER       NOT NULL,
  DOCUMENT_ID        INTEGER       NOT NULL,
  REVIEW_TYPE        VARCHAR(20)   DEFAULT 'PLANNED' NOT NULL,
  PLANNED_DATE       DATE          NOT NULL,
  DUE_DATE           DATE          NOT NULL,
  RESPONSIBLE_ID     VARCHAR(50),
  RESPONSIBLE_NAME   VARCHAR(200),
  STARTED_AT         TIMESTAMP,
  COMPLETED_AT       TIMESTAMP,
  RESULT             VARCHAR(20),                 -- NULL = в работе
  NEW_PERIOD_MONTHS  SMALLINT,
  COMMENT            VARCHAR(2000),
  CLOSED_BY          VARCHAR(200),
  CREATED_AT         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT PK_DOC_REVIEWS PRIMARY KEY (ID),
  CONSTRAINT FK_REVIEW_DOC FOREIGN KEY (DOCUMENT_ID) REFERENCES DOCUMENTS (ID) ON DELETE CASCADE,
  CONSTRAINT CK_REVIEW_TYPE   CHECK (REVIEW_TYPE IN ('PLANNED', 'EARLY', 'EXTRAORDINARY')),
  CONSTRAINT CK_REVIEW_RESULT CHECK (RESULT IS NULL OR RESULT IN ('ACTUAL', 'REVISED', 'CANCELLED')),
  CONSTRAINT CK_REVIEW_DUE    CHECK (DUE_DATE >= PLANNED_DATE - 3650)
);

CREATE TABLE DOC_TAGS (
  DOCUMENT_ID INTEGER NOT NULL,
  TAG_ID      INTEGER NOT NULL,
  CONSTRAINT PK_DOC_TAGS PRIMARY KEY (DOCUMENT_ID, TAG_ID),
  CONSTRAINT FK_DT_DOC FOREIGN KEY (DOCUMENT_ID) REFERENCES DOCUMENTS (ID) ON DELETE CASCADE,
  CONSTRAINT FK_DT_TAG FOREIGN KEY (TAG_ID)      REFERENCES TAGS (ID) ON DELETE CASCADE
);

CREATE TABLE DOC_LINKS (
  ID              INTEGER      NOT NULL,
  SOURCE_ID       INTEGER      NOT NULL,
  TARGET_ID       INTEGER      NOT NULL,
  LINK_TYPE       VARCHAR(20)  NOT NULL,
  COMMENT         VARCHAR(500),
  CREATED_AT      TIMESTAMP    DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT PK_DOC_LINKS PRIMARY KEY (ID),
  CONSTRAINT UQ_DOC_LINKS UNIQUE (SOURCE_ID, TARGET_ID, LINK_TYPE),
  CONSTRAINT FK_LINK_SRC CHECK_FOREIGN_KEY_1 (SOURCE_ID) ... -- см. примечание ниже
);
```

> Примечание к `DOC_LINKS`: синтаксис внешних ключей одинаков для обоих столбцов, поэтому в реальной миграции используется стандартная запись `FOREIGN KEY (SOURCE_ID) REFERENCES DOCUMENTS (ID) ON DELETE CASCADE` и такая же для `TARGET_ID` (два отдельных ограничения `FK_LINK_SOURCE`, `FK_LINK_TARGET`). Дополнительно — `CHECK (SOURCE_ID <> TARGET_ID)`.

`LINK_TYPE`: `REPLACES` (заменяет), `REPLACED_BY` (заменён; обратная запись создаётся автоматически), `SUPPLEMENTS` (дополняет), `SEE_ALSO` (см. также). Для типа `REPLACES` связь автоматически отражается в карточке заменённого документа, что закрывает цель Ц4 («не использовать отменённые документы»).

## 6.5. Поиск

```sql
ALTER TABLE DOCUMENTS ADD SEARCH_TEXT VARCHAR(8000);
ALTER TABLE DOCUMENTS ADD SEARCH_TS   TIMESTAMP;

CREATE TABLE SEARCH_TOKENS (
  DOCUMENT_ID INTEGER     NOT NULL,
  TOKEN       VARCHAR(60) NOT NULL,
  WEIGHT      SMALLINT    DEFAULT 1 NOT NULL,   -- 3 — номер/наименование, 2 — ключевые слова/теги, 1 — аннотация
  CONSTRAINT PK_SEARCH_TOKENS PRIMARY KEY (DOCUMENT_ID, TOKEN),
  CONSTRAINT FK_ST_DOC FOREIGN KEY (DOCUMENT_ID) REFERENCES DOCUMENTS (ID) ON DELETE CASCADE
);
CREATE INDEX IDX_ST_TOKEN ON SEARCH_TOKENS (TOKEN);
```

`SEARCH_TEXT` формируется как конкатенация нормализованных полей: `REG_NUMBER + ' | ' + TITLE + ' | ' + SHORT_TITLE + ' | ' + ANNOTATION + ' | ' + KEYWORDS + ' | ' + раздел + ' | ' + теги + ' | ' + вид` в нижнем регистре. Пересобирается при изменении карточки или её тегов.

Стратегия поиска (`SEARCH_MODE`):

| Режим | Как работает | Когда применять |
|---|---|---|
| `tokens` (по умолчанию) | Разбиение запроса на токены; для каждого — проверка наличия в `SEARCH_TOKENS` (по индексу) с префиксным совпадением; пересечение результатов | Основной режим, пока `SEARCH_TOKENS` не превышает разумный объём |
| `containing` | `SEARCH_TEXT CONTAINING ?` по всему полю | Резерв: без обслуживания индекса, медленнее на больших объёмах |
| Внешний индекс (вторая очередь) | Отдельный процесс индексирует содержимое файлов (PDF/DOCX/OCR) и складывает токены в ту же таблицу с `WEIGHT = 4` | При требовании находить слова внутри документов |

Индексы поиска:

```sql
CREATE INDEX IDX_DOC_STATUS        ON DOCUMENTS (STATUS);
CREATE INDEX IDX_DOC_SECTION       ON DOCUMENTS (SECTION_ID);
CREATE INDEX IDX_DOC_DIVISION      ON DOCUMENTS (DIVISION_ID);
CREATE INDEX IDX_DOC_TYPE          ON DOCUMENTS (DOC_TYPE_ID);
CREATE INDEX IDX_DOC_REVIEW_DATE   ON DOCUMENTS (NEXT_REVIEW_DATE);
CREATE INDEX IDX_DOC_UPDATED       ON DOCUMENTS (UPDATED_AT);
CREATE INDEX IDX_DOC_RESPONSIBLE   ON DOCUMENTS (RESPONSIBLE_ID);
CREATE INDEX IDX_DOC_DELETED       ON DOCUMENTS (IS_DELETED);
CREATE INDEX IDX_VER_DOC           ON DOC_VERSIONS (DOCUMENT_ID, VERSION_NO);
CREATE INDEX IDX_VER_CURRENT       ON DOC_VERSIONS (DOCUMENT_ID) WHERE IS_CURRENT = 1; -- Firebird 3+: не поддерживается
CREATE INDEX IDX_FILE_DOC          ON DOC_FILES (DOCUMENT_ID);
CREATE INDEX IDX_FILE_VERSION      ON DOC_FILES (VERSION_ID);
CREATE INDEX IDX_FILE_SHA          ON DOC_FILES (SHA256);
CREATE INDEX IDX_REVIEW_DOC        ON DOC_REVIEWS (DOCUMENT_ID);
CREATE INDEX IDX_REVIEW_DUE        ON DOC_REVIEWS (DUE_DATE, RESULT);
CREATE INDEX IDX_DT_TAG            ON DOC_TAGS (TAG_ID);
CREATE INDEX IDX_LINK_TARGET       ON DOC_LINKS (TARGET_ID);
```

> Ключевое слово `WHERE` в `CREATE INDEX` Firebird не поддерживает — частичный индекс `IDX_VER_CURRENT` заменяется обычным составным `CREATE INDEX IDX_VER_CUR ON DOC_VERSIONS (DOCUMENT_ID, IS_CURRENT)`.

## 6.6. Служебные таблицы

```sql
CREATE TABLE AUDIT_LOG (
  ID          BIGINT       NOT NULL,
  AT_TS       TIMESTAMP    DEFAULT CURRENT_TIMESTAMP NOT NULL,
  USER_ID     VARCHAR(50),
  USER_NAME   VARCHAR(200),
  ACTION      VARCHAR(40)  NOT NULL,   -- CREATE_DOCUMENT, UPDATE_DOCUMENT, APPROVE_VERSION,…
  ENTITY      VARCHAR(30)  NOT NULL,   -- DOCUMENT, VERSION, FILE, REVIEW, USER, REFERENCE
  ENTITY_ID   INTEGER,
  DOCUMENT_ID INTEGER,                 -- для быстрого фильтра «история документа»
  PAYLOAD     VARCHAR(4000),           -- JSON: {before:{…}, after:{…}} или параметры выгрузки
  IP          VARCHAR(45),
  REQUEST_ID  VARCHAR(40),
  CONSTRAINT PK_AUDIT_LOG PRIMARY KEY (ID)
);
CREATE INDEX IDX_AUDIT_DOC   ON AUDIT_LOG (DOCUMENT_ID, AT_TS);
CREATE INDEX IDX_AUDIT_USER  ON AUDIT_LOG (USER_ID, AT_TS);
CREATE INDEX IDX_AUDIT_TS    ON AUDIT_LOG (AT_TS);

CREATE TABLE SYNC_DELETIONS (
  ENTITY     VARCHAR(30) NOT NULL,
  ENTITY_ID  INTEGER     NOT NULL,
  DELETED_AT TIMESTAMP   DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT PK_SYNC_DELETIONS PRIMARY KEY (ENTITY, ENTITY_ID)
);

CREATE TABLE SCHEMA_MIGRATIONS (
  VERSION      INTEGER      NOT NULL,
  NAME         VARCHAR(200) NOT NULL,
  CHECKSUM     VARCHAR(64)  NOT NULL,
  APPLIED_AT   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP NOT NULL,
  DURATION_MS  INTEGER,
  CONSTRAINT PK_SCHEMA_MIGRATIONS PRIMARY KEY (VERSION)
);
```

Удаление документа двухступенчатое:

1. `DELETE /documents/:id` — карточка помечается `IS_DELETED = 1`, версии и файлы остаются, запись попадает в `SYNC_DELETIONS` для клиентов.
2. `DELETE /documents/:id/purge` (право `documents.purge`, только `admin`) — физическое удаление строк и файлов; требует указания причины; пишется в аудит.

Это принципиальное отличие от прототипа, где удаление листка сразу уничтожало дефекты без возможности отмены.

## 6.7. База учётных записей

```sql
CREATE TABLE DIVISIONS (            -- копия справочника подразделений для проверки FK и списка при входе
  ID        INTEGER      NOT NULL,
  CODE      VARCHAR(20)  NOT NULL,
  NAME      VARCHAR(200) NOT NULL,
  CONSTRAINT PK_UDIVISIONS PRIMARY KEY (ID)
);

CREATE TABLE USERS (
  ID                    VARCHAR(50)  NOT NULL,
  USERNAME              VARCHAR(100) NOT NULL,
  PASSWORD              VARCHAR(200) CHARACTER SET NONE NOT NULL,   -- bcrypt
  DISPLAY_NAME          VARCHAR(200) NOT NULL,
  ROLE                  VARCHAR(30)  DEFAULT 'reader' NOT NULL,
  DIVISION_ID           INTEGER,
  EMAIL                 VARCHAR(200),
  MUST_CHANGE_PASSWORD  SMALLINT     DEFAULT 1 NOT NULL,
  IS_ACTIVE             SMALLINT     DEFAULT 1 NOT NULL,
  TOKEN_VERSION         INTEGER      DEFAULT 1 NOT NULL,
  FAILED_ATTEMPTS       SMALLINT     DEFAULT 0 NOT NULL,
  LOCKED_UNTIL          TIMESTAMP,
  LAST_LOGIN_AT         TIMESTAMP,
  PASSWORD_CHANGED_AT   TIMESTAMP,
  CREATED_AT            TIMESTAMP    DEFAULT CURRENT_TIMESTAMP NOT NULL,
  CONSTRAINT PK_USERS PRIMARY KEY (ID),
  CONSTRAINT UQ_USERS_USERNAME UNIQUE (USERNAME),
  CONSTRAINT FK_USERS_DIVISION FOREIGN KEY (DIVISION_ID) REFERENCES DIVISIONS (ID),
  CONSTRAINT CK_USERS_ROLE CHECK (ROLE IN ('admin','chief','editor','approver','reader','observer')),
  CONSTRAINT CK_USERS_ACTIVE CHECK (IS_ACTIVE IN (0,1)),
  CONSTRAINT CK_USERS_MCP CHECK (MUST_CHANGE_PASSWORD IN (0,1))
);

CREATE TABLE ROLE_PERMISSIONS (
  ROLE       VARCHAR(30) NOT NULL,
  PERMISSION VARCHAR(50) NOT NULL,
  CONSTRAINT PK_ROLE_PERMISSIONS PRIMARY KEY (ROLE, PERMISSION)
);

CREATE TABLE USER_ALLOWED_SECTIONS (
  USER_ID    VARCHAR(50) NOT NULL,
  SECTION_ID INTEGER     NOT NULL,
  CONSTRAINT PK_UAS PRIMARY KEY (USER_ID, SECTION_ID),
  CONSTRAINT FK_UAS_USER FOREIGN KEY (USER_ID) REFERENCES USERS (ID) ON DELETE CASCADE
);

CREATE TABLE USER_ALLOWED_DIVISIONS (
  USER_ID     VARCHAR(50) NOT NULL,
  DIVISION_ID INTEGER     NOT NULL,
  CONSTRAINT PK_UAD PRIMARY KEY (USER_ID, DIVISION_ID),
  CONSTRAINT FK_UAD_USER FOREIGN KEY (USER_ID) REFERENCES USERS (ID) ON DELETE CASCADE
);

CREATE TABLE REFRESH_TOKENS (
  ID          VARCHAR(64)  NOT NULL,   -- jti
  USER_ID     VARCHAR(50)  NOT NULL,
  TOKEN_HASH  VARCHAR(64)  NOT NULL,   -- SHA-256 от refresh-токена
  ISSUED_AT   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP NOT NULL,
  EXPIRES_AT  TIMESTAMP    NOT NULL,
  REVOKED_AT  TIMESTAMP,
  USER_AGENT  VARCHAR(300),
  IP          VARCHAR(45),
  CONSTRAINT PK_REFRESH_TOKENS PRIMARY KEY (ID),
  CONSTRAINT FK_RT_USER FOREIGN KEY (USER_ID) REFERENCES USERS (ID) ON DELETE CASCADE
);
CREATE INDEX IDX_RT_USER ON REFRESH_TOKENS (USER_ID);
CREATE INDEX IDX_RT_EXP ON REFRESH_TOKENS (EXPIRES_AT);
```

Генераторы (создаются миграцией `001_init`):

```sql
CREATE SEQUENCE GEN_DOCUMENTS_ID;
CREATE SEQUENCE GEN_DOC_VERSIONS_ID;
CREATE SEQUENCE GEN_DOC_FILES_ID;
CREATE SEQUENCE GEN_DOC_REVIEWS_ID;
CREATE SEQUENCE GEN_TAGS_ID;
CREATE SEQUENCE GEN_AUDIT_LOG_ID;
CREATE SEQUENCE GEN_DOC_LINKS_ID;
```

Идентификаторы получаются в коде через `SELECT NEXT VALUE FOR GEN_X FROM RDB$DATABASE` (как в прототипе), а не триггерами: это позволяет узнать ID до вставки и использовать его для связанных записей в одной транзакции.

## 6.8. Статусная модель документа

```
                       ┌──────────────┐
         создание ───► │   PROJECT    │  Проект
                       └──────┬───────┘
                              │ утвердить (versions.approve)
                              ▼
                       ┌──────────────┐   срок пересмотра подошёл /
        возврат в ───► │    ACTIVE    │ ◄── назначен пересмотр
        проект         │   Действует  │
                       └──────┬───────┘
                              │ назначен пересмотр (reviews.plan)
                              ▼
                       ┌──────────────┐
                       │    REVIEW    │  Пересматривается
                       └──────┬───────┘
             пересмотр закрыт │         │ отменить документ
             результатом     │         ▼
             ACTUAL/REVISED  │   ┌──────────────┐
                             └──►│  CANCELLED   │  Отменён
                                 └──────────────┘
                                        │ восстановить
                                        └──► PROJECT
```

| Переход | Право | Условия | Побочные эффекты |
|---|---|---|---|
| `PROJECT → ACTIVE` | `versions.approve` | Есть версия в состоянии `APPROVED` | `EFFECTIVE_DATE` (если пуста) = сегодня; `NEXT_REVIEW_DATE` = +периодичность; аудит |
| `ACTIVE → REVIEW` | `reviews.plan` | — | Создаётся запись `DOC_REVIEWS`; аудит |
| `REVIEW → ACTIVE` | `reviews.close` | Пересмотр закрыт с результатом `ACTUAL` или `REVISED` | `LAST_REVIEW_DATE` = сегодня; `NEXT_REVIEW_DATE` пересчитывается; аудит |
| `ACTIVE/REVIEW → CANCELLED` | `documents.status` | Указана причина | Создаётся связь `REPLACED_BY` (если указан заменяющий); аудит |
| `CANCELLED → PROJECT` | `documents.status` | — | Связь `REPLACED_BY` удаляется; аудит |
| `* → удалён` (soft) | `documents.delete` | — | `IS_DELETED = 1`, tombstone для клиентов, аудит |
| `удалён → физически` | `documents.purge` | Только `admin`, указана причина | Удаление строк и файлов, аудит |

Запрещённые переходы возвращают `409 STATUS_TRANSITION_FORBIDDEN`. Правила живут в одном модуле (`server/lib/lifecycle.js`), а не размазаны по роутерам.

## 6.9. Состояния версии

| Состояние | Значение | Кто переводит |
|---|---|---|
| `DRAFT` | Черновик: файл можно заменять, метаданные править | `editor` (право `versions.edit`) |
| `ON_APPROVAL` | Отправлена на утверждение, правка запрещена | `editor` |
| `APPROVED` | Утверждена; может стать актуальной | `approver` (`versions.approve`) |
| `SUPERSEDED` | Заменена более новой версией; хранится для истории | Автоматически при утверждении новой |

Инварианты (проверяются в транзакции утверждения):

1. У документа не более одной версии с `IS_CURRENT = 1`.
2. `IS_CURRENT = 1` возможен только при `STATE = 'APPROVED'`.
3. `DOCUMENTS.CURRENT_VERSION_ID` указывает на версию с `IS_CURRENT = 1`.
4. Утверждение новой версии снимает `IS_CURRENT` со всех прочих версий документа.
5. Номер версии уникален в пределах документа и монотонно возрастает.

Эти инварианты дублируются проверкой целостности (`GET /admin/consistency`, вторая очередь) и тестом на уровне интеграционных тестов БД.

## 6.10. Объёмы и расчёт хранения

| Объект | Количество (первая очередь) | Оценка объёма БД |
|---|---|---|
| Карточки | 20 000 | ~20 МБ |
| Версии | 100 000 | ~40 МБ |
| Пересмотры | 60 000 | ~15 МБ |
| Файлы (метаданные) | 200 000 | ~60 МБ |
| Теги + связи | 300 000 | ~25 МБ |
| Токены поиска | ~2 000 000 | ~120 МБ |
| Аудит (5 лет) | ~2 000 000 | ~400 МБ |
| **Итого БД** | | **≈ 0,7 ГБ** |
| Файлы на диске | 200 000 × средний 300 КБ | **≈ 60 ГБ** (при лимите 500 ГБ — запас на рост) |

Вывод: узкое место — не БД, а файловое хранилище и его бэкап. Отсюда требование отдельного тома и отдельного расписания копирования.
