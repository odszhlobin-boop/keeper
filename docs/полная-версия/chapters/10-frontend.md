# 10. Архитектура клиентской части (Feature-Sliced Design)

## 10.1. Слои и правило зависимостей

```
src/
├── index.tsx              bootstrap вне слоёв
├── app/                   запуск, провайдеры, роутер, глобальные стили
├── pages/                 страницы: только склейка слоёв
├── widgets/               крупные самостоятельные блоки интерфейса
├── features/              действия пользователя (то, что он «делает»)
├── entities/              предметные сущности: тип, API, отображение
└── shared/                доменно-нейтральное ядро: UI-kit, утилиты, стили, API-клиент
```

Правило: **слой может импортировать только слои ниже себя**. Обратные импорты запрещены. Внутри слоя слайсы импортируют друг друга через публичный API (`index.ts`), а не по внутренним путям.

```
app ──► pages ──► widgets ──► features ──► entities ──► shared
```

| Слой | Что можно | Что нельзя |
|---|---|---|
| `shared` | Всё, что не знает о домене | Импортировать `entities` и выше; знать слова «документ», «пересмотр» |
| `entities` | Свои типы, API, отображение сущности; `shared` | Знать про действия пользователя, модалки, страницы |
| `features` | Свои формы и действия; `entities`, `shared` | Знать про страницы и другие фичи |
| `widgets` | Компоновка сущностей и фич; `features`, `entities`, `shared` | Знать про конкретный маршрут |
| `pages` | Склейка виджетов и фич под маршрут | Содержать бизнес-логику, которую можно переиспользовать |
| `app` | Провайдеры, роутер, глобальные стили | Знать о внутренностях виджетов |

### Контроль границ (исправление дефекта И7)

Границы проверяются линтером, а не ревью:

| Правило ESLint | Что делает |
|---|---|
| `boundaries/element-types` | Запрещает импорт «вверх» по слоям |
| `no-restricted-imports` (шаблон `@/shared/*/*/**`, `@/entities/*/*/**`, …) | Запрещает глубокие импорты в обход `index.ts` |
| `import/no-cycle` | Запрещает циклические зависимости |
| `import/order` | Порядок импортов: внешние → `@/app` → `@/pages` → … → `@/shared` → относительные |

Соглашение о public API: у каждого слайса есть `index.ts`; всё, что не экспортировано, считается внутренним. Единственное исключение — `@/shared/ui/Icons` и `@/shared/styles/*` (агрегирующие модули, глубокий путь которых и есть их API).

## 10.2. Структура слайса

```
entities/Document/
  api/
    documentsApi.ts        injectEndpoints в rtkApi
    index.ts
  model/
    types.ts               Document, DocumentFull, DocStatus, …
    selectors.ts           локальный DocumentRootState (без зависимости от app)
    lifecycle.ts           какие действия доступны при текущем статусе
    index.ts
  ui/
    DocumentRow.tsx        строка таблицы
    DocumentCard.tsx       компактная карточка
    StatusBadge.tsx        бейдж статуса по токенам темы
    DocumentRow.module.scss
    index.ts
  lib/
    formatRegNumber.ts
    reviewState.ts         overdue / soon / ok
    index.ts
  index.ts                 публичный API слайса
```

| Сегмент | Назначение | Правило |
|---|---|---|
| `api` | Эндпоинты RTK Query и их типы | Только HTTP, никакой бизнес-логики |
| `model` | Типы, слайс, селекторы, доменные правила | Чистые данные и функции; без JSX |
| `ui` | Компоненты отображения | Не ходят в сеть сами: данные приходят пропсами или через хук слайса |
| `lib` | Чистые функции, специфичные для сущности | Покрываются юнит-тестами |
| `index.ts` | Публичный API | Явный список экспортов; никаких `export *` из внутренних модулей |

## 10.3. Слой `app`

### 10.3.1. Bootstrap

Порядок провайдеров (порядок имеет смысл и не меняется без ADR):

```
BrowserRouter
  └── StoreProvider          (нужен раньше ErrorBoundary: fallback использует store)
        └── RefreshGuard     (перехват 401 → refresh → повтор)
              └── ErrorBoundary
                    └── ThemeProvider
                          └── App
```

`RefreshGuard` — новое звено по сравнению с прототипом: он реализует прозрачное обновление токена и избавляет от полной перезагрузки приложения при истечении access-токена (дефект И9).

### 10.3.2. Store

| Решение | Реализация |
|---|---|
| Создание стора | `useState(() => createReduxStore())` — стор не пересоздаётся при ререндере (исправление дефекта И8) |
| Инъекция редьюсеров | `createReducerManager` + `DynamicModuleLoader` на странице; `StateSchema` с опциональными ключами фич |
| Единый root state | `RootState` строится из `StateSchema` в `app`; в `shared` и `entities` используются локальные структурные типы (`ApiRootState`, `UserRootState`) — как приём разрыва зависимости |
| Типизированные хуки | `useAppDispatch`, `useAppSelector` в `shared/lib/hooks` |
| Сброс кэша при смене пользователя | `dispatch(rtkApi.util.resetApiState())` при входе и выходе |

### 10.3.3. Маршрутизация

| Маршрут | Страница | Доступ |
|---|---|---|
| `/` | редирект на `/documents` | — |
| `/login` | `LoginPage` | Аноним |
| `/documents` | `DocumentsPage` (реестр) | Аутентификация |
| `/documents/:id` | `DocumentPage` (карточка) | Аутентификация |
| `/documents/new` | `DocumentCreatePage` | Право `documents.create` |
| `/reviews` | `ReviewsPage` (журнал пересмотров) | Аутентификация |
| `/reviews/queue` | `ReviewQueuePage` (контроль сроков) | Аутентификация |
| `/admin` | `AdminPage` (пользователи / роли / справочники) | Право `users.manage` \| `roles.manage` |
| `/profile` | `ProfilePage` (сессии, смена пароля) | Аутентификация |
| `*` | `NotFoundPage` | — |

Правила: страницы подключаются через `lazy()`; `RequireAuth` запоминает целевой маршрут в `state.from` и **возвращает** на него после входа (в прототипе `state.from` передавался, но не читался); `RequirePermission` скрывает маршруты, недоступные по правам, и перенаправляет с сообщением.

## 10.4. Слой `pages`

| Страница | Роль | Состав |
|---|---|---|
| `LoginPage` | Вход | `features/Auth.LoginForm` |
| `DocumentsPage` | Реестр: поиск, фасеты, таблица, выгрузка | `widgets/DocumentsRegistry`, `features/DocumentsFilter`, `features/ExportRegistry` |
| `DocumentPage` | Карточка документа | `widgets/DocumentHeader`, `widgets/VersionsPanel`, `widgets/AttachmentsPanel`, `widgets/ReviewHistory`, `features/UploadVersion`, `features/ChangeStatus`, `features/ScheduleReview` |
| `DocumentCreatePage` | Создание карточки | `features/DocumentForm` |
| `ReviewsPage` | Журнал пересмотров с фильтрами | `widgets/ReviewsTable`, `features/ReviewsFilter`, `features/CloseReview` |
| `ReviewQueuePage` | Очередь контроля сроков | `widgets/ReviewQueue`, `features/PlanReview` |
| `AdminPage` | Пользователи, роли и права, справочники | `widgets/UsersTable`, `widgets/RolePermissionMatrix`, `widgets/ReferenceEditor` |
| `ProfilePage` | Профиль, сессии, смена пароля | `features/ChangePassword`, `widgets/SessionsList` |
| `ForcePasswordChangePage` | Обязательная смена временного пароля | `features/ChangePassword` в режиме `forced` |
| `NotFoundPage` | 404 | — |

Правило: страница не содержит бизнес-логики — только `DynamicModuleLoader` (подключение слайсов) и компоновку. Вся логика — в `model` фич, виджетов и сущностей.

## 10.5. Слой `widgets`

| Виджет | Назначение | Внутри |
|---|---|---|
| `Navbar` | Верхняя навигация | Кнопки разделов по правам, слот, имя пользователя, индикатор офлайна, переключатель темы, выход |
| `DocumentsRegistry` | Таблица картотеки | Заголовки с сортировкой, фасеты, пагинация, пустые состояния |
| `DocumentHeader` | Шапка карточки | Номер, наименование, статус, раздел, теги, ответственный, срок пересмотра, действия |
| `VersionsPanel` | Версии документа | Список версий, состояние, файл, утверждение |
| `AttachmentsPanel` | Вложения карточки | Список файлов, загрузка, удаление |
| `ReviewHistory` | История пересмотров | Журнал по документу |
| `ReviewsTable` | Журнал пересмотров | Фильтры, сортировка, «светофор» сроков |
| `ReviewQueue` | Очередь контроля | Три группы: просрочено / ≤30 дней / ≤90 дней |
| `GlobalSearch` | Глобальный поиск | Поле с автодополнением, результаты по группам |
| `UsersTable` | Пользователи | Список, поиск, действия |
| `RolePermissionMatrix` | Матрица прав | Группы прав × роли, сохранение диффами |
| `ReferenceEditor` | Справочники | Дерево разделов, теги, виды, подразделения |
| `PageLoader`, `PageError` | Состояния | Загрузка и аварийный экран |

Правило разделения логики: `useX` (данные, правила) и `useXView` (DOM-представление: раскрытие, скролл, размеры) — отдельные хуки. Второй не знает, откуда данные, и тестируется отдельно.

## 10.6. Слой `features`

| Фича | Действие пользователя | Право | Публичный API |
|---|---|---|---|
| `Auth` | Войти, выйти | — | `LoginForm`, `loginThunk`, `logout` |
| `ChangePassword` | Сменить пароль (в т. ч. принудительно) | — | `ChangePasswordForm`, `validateNewPassword` |
| `DocumentForm` | Создать / отредактировать карточку | `documents.create` / `documents.edit` | `DocumentFormModal` |
| `DocumentsFilter` | Отобрать документы | — | `DocumentsFilterBar`, `useDocumentsFilters` |
| `UploadVersion` | Загрузить новую версию с файлом | `versions.create` | `UploadVersionModal` |
| `ApproveVersion` | Утвердить версию, сделать актуальной | `versions.approve` | `ApproveVersionButton` |
| `ChangeStatus` | Сменить статус (отменить, восстановить) | `documents.status` | `ChangeStatusModal` |
| `ScheduleReview` | Назначить пересмотр | `reviews.plan` | `ScheduleReviewModal` |
| `CloseReview` | Закрыть пересмотр с результатом | `reviews.close` | `CloseReviewModal` |
| `AttachFile` | Прикрепить вложение карточки | `documents.edit` | `AttachFileButton` |
| `TagPicker` | Выбрать/создать теги | `tags.manage` | `TagPicker` |
| `ExportRegistry` | Выгрузить реестр в Excel | `export.excel` | `ExportRegistryButton` |
| `SyncToServer` | Обновить кэш, настроить адрес сервера | — | `SyncButton`, `ServerSettingsModal` |
| `ThemeSwitcher` | Переключить тему | — | `ThemeSwitcher` |
| `DeleteDocument` | В корзину / безвозвратно | `documents.delete` / `documents.purge` | `DeleteDocumentMenu` |

Правила: фича не импортирует другие фичи; взаимодействие — через `entities`, общие события или состояние выше. Права передаются в компоненты пропсами (`canEdit`, `canApprove`), а не вычисляются внутри компонента — так компонент остаётся тестируемым без store.

## 10.7. Слой `entities`

| Сущность | Модель | API | UI |
|---|---|---|---|
| `Document` | `Document`, `DocumentFull`, `DocStatus`, `ReviewState`, селекторы | 14 эндпоинтов картотеки | `DocumentRow`, `DocumentCard`, `StatusBadge`, `ReviewDueBadge` |
| `DocumentVersion` | `DocVersion`, `VersionState`, правила перехода | 6 эндпоинтов версий | `VersionRow` |
| `Attachment` | `Attachment`, `FileKind` | 5 эндпоинтов файлов | `AttachmentRow` |
| `Review` | `Review`, `ReviewResult` | 6 эндпоинтов пересмотров | `ReviewRow` |
| `Reference` | `Section`, `DocType`, `Division`, `Tag`, `ReviewPeriod` | 15 эндпоинтов справочников | `SectionTree`, `TagChip` |
| `User` | `User`, `UserRole`, `Permission`, `usePermissions` | 9 эндпоинтов пользователей + 3 права | `UserBadge`, `RoleLabel` |

Соглашения по модели:

| Соглашение | Пример |
|---|---|
| Тип `X` — «как в API-списке», тип `XFull` — карточка целиком | `Document` / `DocumentFull` |
| Денормализованные части — вложенными объектами, а не плоскими полями | `section: { id, name }`, а не `sectionName` |
| Отображаемые подписи статусов — в `lib`, не в компонентах | `STATUS_LABEL[status]` |
| Обогащение справочниками — одна функция на сущность, O(n) через `Map` | `enrichDocuments(rows, refs)` |

## 10.8. Единый API-клиент

Один `rtkApi` с `injectEndpoints` в сущностях (как в прототипе — решение доказало работоспособность на 41 эндпоинте).

| Аспект | Реализация в KEEPER |
|---|---|
| `baseUrl` | Динамический: адрес из настроек приложения (Electron) / `localStorage` (браузер) / `VITE_API_URL`; в dev — относительный путь через Vite-прокси |
| Заголовки | `Authorization: Bearer …`; `X-Request-Id` (генерируется на клиенте для сквозной трассировки) |
| 401 | Перехват → `POST /auth/refresh` → повтор исходного запроса; параллельные 401 объединяются в один refresh (`single-flight`); при неудаче — сброс сессии и переход на `/login` **без перезагрузки документа** |
| Теги | `Document`, `DocumentVersion`, `Attachment`, `Review`, `Reference`, `User`, `Permissions`, `Stats` |
| Схема инвалидации | Точный `id` + `LIST` + агрегат — как в прототипе: мутация карточки инвалидирует `Document:<id>`, `Document:LIST`, `Stats:LIST` |
| Справочники | `queryFn` из кэша IndexedDB с фоновым обновлением из `/reference/bundle`; `keepUnusedDataFor: Infinity` |
| Ошибки | Единый `baseQueryWithReauth` превращает `code` из ответа в типизированную ошибку домена |

## 10.9. Состояние на клиенте

| Тип состояния | Где | Пример |
|---|---|---|
| Серверные данные | RTK Query кэш | Списки документов, карточка, справочники |
| Долгоживущее состояние приложения | Redux-слайсы | Профиль, тема, настройки подключения, фильтры реестра |
| Локальное состояние фичи | `useState` / слайс фичи с `DynamicModuleLoader` | Открытая модалка, выбранные строки, черновик формы |
| Кэш чтения | IndexedDB (Dexie) | Картотека, справочники, метаданные файлов |
| Черновики | IndexedDB (`drafts`) | Незаконченная форма карточки или версии |
| Сессия | `sessionStorage` + память | Профиль, access-токен |

Правила: серверные данные не дублируются в слайсах; всё, что можно получить запросом, живёт в RTK Query; IndexedDB — не второй источник истины, а кэш с временем годности.

## 10.10. Локализация и форматирование

| Аспект | Решение |
|---|---|
| Язык интерфейса | Русский, единый |
| Словарь | Все пользовательские строки — в `shared/i18n/ru.ts` плоским объектом с типизированным ключом; компоненты используют `t('document.status.active')` |
| Причина | В прототипе строки были рассыпаны по JSX, что мешало правкам и проверкам |
| Даты | `dayjs` с локалью `ru`, формат `дд.мм.гггг`; ввод — `input[type=date]` |
| Числа | Разделитель разрядов — неразрывный пробел |
| Окончания | Функция `plural(n, ['день','дня','дней'])` в `shared/lib` — избавляет от склейки строк вроде «опора/Пролёты» |
| Ошибки сервера | Отображается `message` из ответа; неизвестный `code` → общий текст + `requestId` |
