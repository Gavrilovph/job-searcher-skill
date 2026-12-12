# Инструкция: Job Searcher в Cursor (Stage 1)

## 1. Убедись, что скилл установлен

Должен существовать файл:

```
~/.cursor/skills/job-searcher/SKILL.md
```

Рекомендуемая установка — симлинк на клон репозитория (Cursor читает скилл прямо из репо, обновление = `git pull`):

```bash
git clone <repo> ~/Documents/Repositories/job-searcher-skill
mv ~/.cursor/skills/job-searcher ~/.cursor/skills/job-searcher.bak 2>/dev/null   # старая копия, если была
ln -s ~/Documents/Repositories/job-searcher-skill ~/.cursor/skills/job-searcher
ls -la ~/.cursor/skills/job-searcher                                            # → указывает на репо
```

Откат: `rm ~/.cursor/skills/job-searcher && mv ~/.cursor/skills/job-searcher.bak ~/.cursor/skills/job-searcher`.

**Не** клади скилл в `~/.cursor/skills-cursor/` (это внутренние скиллы Cursor).

Нужен Node.js ≥ 20 (`node -v`): фильтры, dedup, отчёт и состояние запусков считает CLI `scripts/pipeline.js`. Зависимостей нет, `npm install` не нужен. Проверка установки:

```bash
cd ~/.cursor/skills/job-searcher && npm test    # все тесты офлайн, exit 0
```

После установки перезапусти Agent chat (новый чат), чтобы скилл подхватился.

## 2. Открой workspace

Открой в Cursor любой проект (или пустую папку), куда можно писать файлы.  
Данные будут здесь:

```
<твой-workspace>/job-searcher-data/
  profile.md
  run-journal.md            # генерирует pipeline.js finish
  reports/
  runs/<run_id>/            # handoff-файлы и state.json каждого запуска
  sources.json              # окна сканирования, watermark'и, кэш ссылок
  vacancies.jsonl           # история решений
  applications.jsonl        # черновики (sent: false)
  feedback.jsonl            # твоя обратная связь (с отменой)
```

Личные данные живут в workspace, не внутри скилла.

## 3. Browser MCP

Для поиска по сайтам и проверки ссылок нужен Cursor browser (`cursor-ide-browser`).

- Если Agent просит разрешение на browser tools — разреши.
- Логины на hh/LinkedIn для Stage 1 **не обязательны** (публичный поиск + отчёт).
- Сессия Cursor browser ≠ твой обычный Chrome.

## 4. Первый запуск (онбординг)

В Agent напиши:

```
Настрой поиск работы
```

или

```
Найди мне работу
```

Ответь на вопросы профиля (должность, keywords, гео, зарплата, блокеры, площадки, TG-каналы…).  
Профиль сохранится в `job-searcher-data/profile.md`.

Перед переходом с версии 2.3 завершите активный запуск прежней версией. История и профиль сохраняются. Новые запуски используют `assessments.json` и проверяют актуальность черновиков.

## 5. Ежедневный прогон

```
Запусти сегодняшний поиск работы
```

Что получишь:

1. Поиск по источникам из профиля (Threads → площадки → TG), инкрементально с последнего успешного скана
2. Фильтрацию / dedup / freshness и ранжирование (сначала готовые к отклику, потом по fit score)
3. Отчёт в `job-searcher-data/reports/<run_id>.md` с отдельным файлом для каждого повторного запуска
4. Запись в `job-searcher-data/run-journal.md`

Если запуск прервался — в новом чате скажи «продолжи поиск»: агент восстановит его по `runs/<run_id>/state.json`.

Авто-отклики **не** отправляются (Stage 1). Вакансии — в «Требуют ручного отклика»; каждая подходящая вакансия получает черновик письма.

## 6. Изменение настроек

Примеры:

```
Покажи мои настройки поиска
Добавь в блокеры 1С
Измени должность на product manager
Убери фильтр по зарплате
```

Обратная связь по вакансиям из отчёта (действует со следующего прогона, всё можно отменить):

```
Не показывай эту вакансию
Уже откликнулся на …
Это дубль / это разные вакансии
Такие вакансии подходят / это не моя роль
Не показывай компанию …      # агент спросит, добавить ли в исключения
Покажи мою обратную связь
Отмени последнюю обратную связь
```

## 7. Если скилл не срабатывает

- Новый чат после установки
- Явно: «используй skill job-searcher»
- Проверь путь `~/.cursor/skills/job-searcher/SKILL.md`
- Для браузера: разреши MCP browser tools в сессии

## 8. Stage 2 (позже)

Авто-отклики и DM HR в Telegram — отдельный opt-in проект (v3.0), не часть скилла. Черновики лежат в `experimental/stage-2/` и не загружаются; в Stage 1 `execution_mode: search_only` запрещает любые отправки.
