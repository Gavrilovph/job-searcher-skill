# Job Searcher — Cursor Skill (Stage 1)

Универсальный скилл поиска работы для Cursor.  
Поиск, фильтры, markdown-отчёт. Авто-отклики — Stage 2.

## Что умеет (Stage 1)

- Онбординг и персональный профиль
- Поиск по площадкам, Threads, Telegram (`t.me/s/...`)
- Фильтры, dedup, freshness
- Ежедневный отчёт в `job-searcher-data/reports/`
- Журнал запусков в `job-searcher-data/run-journal.md`
- Черновики сопроводительных писем (без авто-отправки)

## Что не входит

- Creative / опен-коллы / резиденции
- Авто-отклики и DM HR в Telegram — скилл работает только на чтение (`config/permissions.json`); архив черновиков Stage 2 в `experimental/stage-2/` не загружается

## Установка

Скилл уже ставится в:

```
~/.cursor/skills/job-searcher/
```

Если копируешь вручную — нужна папка с `SKILL.md`, `modes/`, `references/` именно по этому пути (не в `~/.cursor/skills-cursor/`).

Подробная настройка: [SETUP.md](./SETUP.md).

## Первый запуск

В Cursor Agent напиши:

```
Найди мне работу
```

или

```
Настрой поиск работы
```

Агент прочитает скилл, проведёт онбординг и сохранит профиль в `job-searcher-data/profile.md` текущего workspace.

## Ежедневный поиск

```
Запусти сегодняшний поиск работы
```

Отчёт: `job-searcher-data/reports/YYYY-MM-DD.md`.

## Структура

```
SKILL.md                 правила + карта режимов
modes/                   profiling, orchestrator, daily-search, telegram, threads, apply, report
references/              platforms, filters, dedup, freshness, profile-template, run-journal, hh-api-setup
job-searcher-data/         создаётся в workspace при работе (профиль, отчёты, journal) — не часть скилла
```

## Требования

| | |
|---|---|
| Cursor | Agent с доступом к skills |
| Browser | `cursor-ide-browser` для площадок и проверки ссылок |
| Workspace | любой проект, куда можно писать `job-searcher-data/` |

## Автор

Vladimir Gavrilov — [v@gavrilov-dev.ru](mailto:v@gavrilov-dev.ru)

## Лицензия

[MIT](./LICENSE)
