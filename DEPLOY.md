# Развёртывание KEEPER

Две дороги: запустить то, что уже развёрнуто на этом компьютере, и поставить с нуля на другой.

## 1. Уже развёрнуто здесь

| Что | Где |
|---|---|
| Firebird 5 (служба `FirebirdServerDefaultInstance`, порт 3050) | `C:\Program Files\Firebird\Firebird_5_0` |
| База | `C:\KEEPER\db\keeper.fdb` |
| Файлы документов | `C:\KEEPER\files` |
| Конфигурация | `keeper\server\.env` (учётка `SYSDBA` / `keeperTest1`) |
| 22 документа СТП (324 МБ) | импортированы в раздел «СТП на рабочем месте» |
| Пароль админ-режима | `adminODS` |

Запуск:

```powershell
cd C:\Users\user\Documents\deepseek-harness\default-workspace\keeper
npm start
```

Открыть <http://127.0.0.1:8444> — картотека работает, кнопка «Админ» открывает редактирование.

Проверка живого развёртывания (13 проверок: вход, создание карточки с PDF, кириллица в имени файла
в базе и в заголовке скачивания, продление с основанием,
поиск, снятие/возврат, удаление):

```powershell
npm run verify:deploy -- "D:\DSH\СТП\СТП на рабочем месте\СТП 33240.01.218-25 Диспетчерские наименования.pdf"
```

## 2. С нуля на другом компьютере

```powershell
# 1. Firebird 5 (x64) и Node.js 18+  — установлены
# 2. права в firebird.conf (обязательно для node-firebird):
#    WireCrypt  = Enabled          (по умолчанию сервер требует шифрование канала)
#    AuthServer = Srp256, Srp      (по умолчанию только Srp256)
#    → перезапустить службу Firebird

# 3. проект и зависимости
npm ci

# 4. server\.env по образцу .env.example
#    FB_DATABASE, FB_PASSWORD, FILES_ROOT, JWT_SECRET (64 hex)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 5. (необязательно) пустая база вручную — если автосоздание при старте не сработало
npm run db:create

# 6. сборка интерфейса
npm run build

# 7. первый запуск: создание базы и схемы, справочники, пароль админ-режима
npm start

# 8. наполнение из папки (без --apply — только показать план)
npm run import:docs -- --dir "D:\DSH\СТП\СТП на рабочем месте" --apply
```

Служба на сервере (pm2):

```powershell
npm i -g pm2
pm2 start server/index.js --name keeper
pm2 save
```

## 3. Почему в firebird.conf нужны правки

`node-firebird` — чистый JavaScript-драйвер: он не умеет шифровать канал (`WIRE_CRYPT_DISABLE`)
и знает только `Srp`/`Legacy_Auth`. Firebird 5 по умолчанию требует шифрование и предлагает только
`Srp256`, поэтому подключение падает с `Incompatible wire encryption levels` или «ошибка при входе».

- `WireCrypt = Enabled` — шифрование остаётся доступным для штатных клиентов, но не обязательным;
- `AuthServer = Srp256, Srp` — `Srp256` остаётся первым, `Srp` добавлен для драйвера.

Резервная копия исходного файла: `firebird.conf.keeper-backup`.

## 4. Ограничения, о которых стоит знать

- **Текст ищется только там, где он есть.** 21 из 22 PDF — сканы без текстового слоя (2527 страниц).
  Поиск находит их по номеру и названию, но не по содержанию. Нужен OCR: `ocrmypdf --lang rus ...`,
  затем `npm run extract:text -- --all`.
- **Создание базы** — автоматически при первом запуске: сервер создаёт каталог и файл базы,
  применяет миграции и сиды. `npm run db:create` — резервный путь через `isql` на случай,
  когда у службы Firebird нет прав на каталог.
- **Пароль SYSDBA пришлось задать.** На этом компьютере он не был известен (локальные подключения
  шли без проверки пароля). Установлен `keeperTest1`, он же в `server/.env`. Если этим экземпляром
  пользуется другое приложение — синхронизируйте пароль в его конфигурации.
- **Порт 8444** и режим `production`; при прокси через АИС «Листки осмотра» задайте `BASE_PATH=/keeper`.

## 5. Обслуживание

```powershell
npm run admin:reset                 # новый случайный пароль админ-режима
npm run admin:reset -- --password … # заданный
npm run extract:text -- --all       # перечитать текстовый слой всех PDF
npm run import:docs -- --dir … --apply
```

Резервная копия: остановить службу KEEPER (сервер), скопировать `C:\KEEPER\db\keeper.fdb`
и каталог `C:\KEEPER\files`. Горячая копия — `gbak`:

```powershell
& "C:\Program Files\Firebird\Firebird_5_0\gbak.exe" -b -user SYSDBA -password keeperTest1 `
  "127.0.0.1:C:\KEEPER\db\keeper.fdb" "C:\KEEPER\backup\keeper-$(Get-Date -f yyyyMMdd).fbk"
```

## 6. Перенос готовой базы на другой сервер

В комплекте (`data\db\keeper.fdb` + `data\files`) уже лежит наполненная картотека: 67 документов,
один раздел, теги, пароль админ-режима. Импорт после переноса не нужен.

1. Распаковать пакет на сервере. Данные разложить в `C:\KEEPER\db\keeper.fdb` и `C:\KEEPER\files`,
   либо указать в `.env` пути внутри папки приложения (`…\data\db\keeper.fdb`, `…\data\files`).
2. Проверить в `server\.env`: `FB_PASSWORD` (пароль SYSDBA **серверного** Firebird),
   `FB_DATABASE`, `FILES_ROOT`, `PORT`.
3. Права: службе Firebird — на каталог базы, процессу Node — на каталог файлов.
4. Запустить `npm start`, проверить `/readyz` и `GET /api/v1/stats/summary` (`total: 67`),
   открыть пару документов.
5. Пароль админ-режима уже в базе (`adminODS`) — сменить в «Админ → Настройки».

Горячий перенос без остановки старого сервера — `gbak -b` → `gbak -c` (см. раздел 5).
Пошаговый вариант с командами — в README пакета, раздел «Перенос на сервер».
