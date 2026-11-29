import os, re, io

BASE = r"C:\Users\user\Documents\deepseek-harness\default-workspace\keeper-architecture"
CH = os.path.join(BASE, "chapters")
OUT = os.path.join(BASE, "KEEPER-Архитектура.md")

order = [
    "01-intro.md", "02-inheritance.md", "03-architecture.md", "04-stack.md",
    "05-server.md", "06-data-model.md", "07-files.md", "08-security.md",
    "09-api.md", "10-frontend.md", "11-ui.md", "12-scenarios.md",
    "13-offline.md", "14-export.md", "15-quality.md", "16-build-deploy.md",
    "17-ops.md", "18-plan.md", "19-risks.md", "20-appendix.md",
]

parts = []
for name in order:
    p = os.path.join(CH, name)
    with io.open(p, encoding="utf-8") as f:
        parts.append(f.read().rstrip() + "\n")

body = "\n\n".join(parts)

# --- вставка схем в нужные места ---
inserts = [
    ("## 3.2. Компоненты и ответственность",
     "![Схема 1. Компонентная архитектура KEEPER](assets/01-components.png)\n\n*Схема 1. Компонентная архитектура: клиент, сервер приложения, хранилище.*\n"),
    ("## 3.6. Слои доступа к данным",
     "![Схема 2. Схема развёртывания](assets/02-deployment.png)\n\n*Схема 2. Схема развёртывания: сервер приложения, Firebird, рабочие места.*\n"),
    ("## 5.3. Конфигурация",
     "![Схема 3. Конвейер обработки запроса](assets/03-pipeline.png)\n\n*Схема 3. Конвейер обработки запроса: 18 шагов и восемь слоёв доступа к данным.*\n"),
    ("## 6.3. Справочники",
     "![Схема 4. Логическая модель данных](assets/04-data-model.png)\n\n*Схема 4. Логическая модель данных.*\n"),
    ("## 10.2. Структура слайса",
     "![Схема 5. Слои клиентской части](assets/05-fsd-layers.png)\n\n*Схема 5. Слои клиентской части (Feature-Sliced Design).*\n"),
]
for anchor, block in inserts:
    if anchor not in body:
        raise SystemExit("anchor not found: " + anchor)
    body = body.replace(anchor, block + "\n" + anchor, 1)

# --- титульный лист ---
title = """# Автоматизированная информационная система «Единая картотека технической документации»

## АИС «KEEPER»

### Архитектурный проект

---

| Параметр | Значение |
|---|---|
| Документ | Архитектура программного обеспечения (architecture blueprint) |
| Версия документа | 1.0 |
| Система | АИС «Единая картотека технической документации» (KEEPER) |
| Назначение | Централизованное ведение, хранение и поиск технической документации организации |
| Объект наследования архитектуры | АИС «Листки осмотра воздушных линий» (InspectionList), пилотный проект |
| Технологический стек | React 18 + TypeScript + Vite · Electron · Node.js + Express · Firebird 5 |
| Статус | Готов к оценке и реализации. Код в поставку не входит |

---

Документ подготовлен на основе изучения действующей системы InspectionList: исходного кода клиентской и серверной частей, схемы баз данных Firebird, конфигурации сборки, скриптов эксплуатации, а также комплекта проектной документации (техническое задание, руководство пользователя, описание мер защиты, инструкция по развёртыванию).

Архитектура InspectionList принята за основу и воспроизводится в KEEPER с сохранением проверенных решений и с исправлением выявленных при анализе недостатков. Предметная область заменена полностью: вместо листков осмотра воздушных линий и дефектов по опорам система ведёт картотеку технической документации с версиями, файлами, статусами и контролем сроков пересмотра.

---

"""
# --- оглавление ---
import re as _re
toc_lines = []
for line in (title + body).splitlines():
    if line.startswith("# ") and not line.startswith("## "):
        t = line[2:].strip()
        if t.startswith("Автоматизированная информационная система"):
            continue
        toc_lines.append("- **" + t + "**")
    elif line.startswith("## "):
        t = line[3:].strip()
        if _re.match(r"^\d+\.\d+\.\s", t):
            toc_lines.append("    - " + t)
toc = "## Содержание\n\n" + "\n".join(toc_lines) + "\n\n---\n\n"

full = title + toc + body
# убрать дублирующийся H1 (титул уже дал заголовок) — оставляем как есть

with io.open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write(full)

n_lines = full.count("\n")
n_words = len(re.findall(r"\w+", full))
print("written:", OUT)
print("lines:", n_lines, "words:", n_words, "chars:", len(full))
print("headings h2:", sum(1 for l in full.splitlines() if l.startswith("## ")))
print("tables:", sum(1 for l in full.splitlines() if l.startswith("|")))



