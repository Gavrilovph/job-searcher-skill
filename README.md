# Job Searcher — Cursor Skill (Stage 1)

Универсальный скилл поиска работы для Cursor.  
Поиск, фильтры, ранжирование, markdown-отчёт. Только чтение — ничего не отправляется.

## Что умеет (Stage 1)

- Онбординг и персональный профиль
- Поиск по площадкам, Threads, Telegram (`t.me/s/...`)
- Детерминированные фильтры, dedup по identity, freshness (возраст + доступность)
- Ранжирование: fit score + completeness (неизвестное ≠ несоответствие)
- Обратная связь: «не показывай», «уже откликнулся», «это дубль», «такие подходят» — с отменой
- Инкрементальный сбор (watermark/cursor на источник), восстановление прерванного запуска
- Ежедневный отчёт в `job-searcher-data/reports/`, журнал и метрики запусков
- Черновики сопроводительных писем (без авто-отправки)

## Что не входит

- Creative / опен-коллы / резиденции
- Авто-отклики и DM HR в Telegram — скилл работает только на чтение (`config/permissions.json`, `execution_mode: search_only`); архив черновиков Stage 2 в `experimental/stage-2/` не загружается

## Архитектура

LLM-агент собирает данные и пишет JSON-handoff'ы; все решения принимает Node CLI без зависимостей и без сети.

```
profile.md ─► profile.snapshot.json ─► plan (окна сканирования из sources.json)
  ─► Agent 1: raw_vacancies.json + sources_ledger.json
  ─► CLI: normalize → dedup → evaluate (+ rank) ─► filtered_vacancies.json
  ─► enrich (round-robin очередь описаний/ссылок) ─► повтор all
  ─► report (locked 8 секций, self-check) ─► finish (sources.json, history, journal)
```

- Каждый handoff валидируется по `schemas/*.schema.json`; запись атомарная; `runs/<run_id>/state.json` + lock.
- Текст вакансий — данные, не инструкции (тест на prompt injection).
- LLM даёт только проверяемые цитаты (`semantic_evidence.json`); `pass / needs_review / block` решает код.

Подробно: [`modes/orchestrator.md`](./modes/orchestrator.md), фильтры и ранжирование — [`references/filters.md`](./references/filters.md).

## Установка

Скилл должен лежать в `~/.cursor/skills/job-searcher/` (не в `~/.cursor/skills-cursor/`). Рекомендуется симлинк на клон репозитория — обновление = `git pull`:

```bash
git clone <repo> ~/Documents/Repositories/job-searcher-skill
ln -s ~/Documents/Repositories/job-searcher-skill ~/.cursor/skills/job-searcher
```

Требуется Node.js ≥ 20. Подробная настройка: [SETUP.md](./SETUP.md).

## Тесты

```bash
npm test     # node --test "tests/**/*.test.js", офлайн, без зависимостей
```

Текущие числа и что покрыто — [`references/tests-baseline.md`](./references/tests-baseline.md).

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
SKILL.md        правила + карта режимов
modes/          profiling, orchestrator, daily-search, telegram, threads, apply, report
references/     platforms, filters, dedup, freshness, profile-template, run-journal, hh-api-setup, tests-baseline
scripts/        pipeline.js (CLI) и модули: normalize, dedup, freshness, filter, salary, rank, report, state, sources, feedback, metrics
schemas/        контракты handoff'ов и хранилища
config/         permissions.json, defaults.json, platforms.json (реестр возможностей площадок)
templates/      report.md (locked)
tests/          node:test + fixtures
experimental/   stage-2 (не загружается)
job-searcher-data/  создаётся в workspace (профиль, runs, отчёты, история) — не часть скилла
```

## Требования

| | |
|---|---|
| Cursor | Agent с доступом к skills |
| Node.js | ≥ 20 (CLI `scripts/pipeline.js`) |
| Browser | `cursor-ide-browser` для площадок и проверки ссылок |
| Workspace | любой проект, куда можно писать `job-searcher-data/` |

## Автор

Vladimir Gavrilov — [v@gavrilov-dev.ru](mailto:v@gavrilov-dev.ru)

## Лицензия

[MIT](./LICENSE)
