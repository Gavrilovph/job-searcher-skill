# Mode: report

## Report — Markdown file (Cursor)

**The daily report is a markdown file** at `job-searcher-data/reports/YYYY-MM-DD.md` (create directories if needed). Not a chat-only dump: write the file, then give the user the path (and a short summary in chat).

**FORMAT IS LOCKED. Never change section order, column names, or structure unless the user explicitly asks.**

**Document structure — REQUIRED sections in this exact order:**

```
# Отчёт по поиску работы — [число месяца на русском]

[дата] · [имя пользователя если известно]

[Краткое summary: первая строка — «N авто-откликов, N TG-сообщений, N вакансий требуют ручного отклика» (Stage 1: авто-отклики и TG-сообщения обычно 0). Ниже — маркированный список «Источники»: по одному пункту на каждый обязательный источник…]

## Авто-отклики [N]
Таблица: Платформа | Вакансия | Компания | Статус | Свежесть
(Stage 1: обычно «Нет вакансий» — авто-отправка отключена)

## TG-сообщения отправлены [N]
Таблица: Компания | Должность | Платформа | HR | Статус
(Stage 1: обычно «Нет вакансий»)

## Требуют ручного отклика [N]
Таблица: Платформа | Компания | Должность | Как откликнуться | Свежесть
- Должность — кликабельная ссылка
- Stage 1: сюда попадают все прошедшие фильтр вакансии (можно добавить черновик письма в «Как откликнуться»)
- Если пользователь пометил «просмотрено, больше не присылать» — записать в профиль `manual_reviewed`

## Заблокированы / Plus [N]
Таблица: Платформа | Компания | Должность | Причина

## Новые платформы — результаты поиска
Таблица: Платформа | Вакансия (ссылка) | Компания | Статус/Действие

## Что сделать вручную
Нумерованный список с кликабельными ссылками и точным действием.

## Список новых платформ этого запуска
Таблица: Платформа | URL | Найдено вакансий | Добавлена в профиль?
(После отчёта — добавить подходящие платформы в `job-searcher-data/profile.md`)
```

**Rules:**

1. **ALL links clickable** — `[anchor](https://full-url)`.
2. **Verify ALL links** before finalizing via `cursor-ide-browser` (or HEAD for hh.ru / Hirify when possible). Dead → remove or «⚠️ сайт недоступен».
3. Hirify short URL: `https://hirify.me/jobs/[ID]`.
4. External career sites — verify by browser navigation.
5. Title in user's language with date.
6. New platforms auto-save into `job-searcher-data/profile.md`.
7. Format immutable without user instruction.
8. New platforms section = only newly discovered platforms.
9. No walls of text — short paragraphs or lists.
10. Stage 1: do not invent auto-apply or TG-sent rows.

**Invitations.** Last 2 months only, newest first, inside existing sections if available.

**Run journal.** After the report, append the run row (`references/run-journal.md`).

---

## Agent 4 — Exit checklist

- [ ] Report written to `job-searcher-data/reports/YYYY-MM-DD.md`
- [ ] All 7 required sections present in order
- [ ] Clickable links; TG rows have message links
- [ ] Links verified
- [ ] Summary has per-source ledger
- [ ] Empty sections say «Нет вакансий» or «—»
- [ ] New platforms saved to profile when applicable
- [ ] Run journal updated
- [ ] User received the file path in chat
