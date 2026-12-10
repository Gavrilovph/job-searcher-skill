# EXPERIMENTAL — Stage 2 messaging to HR contacts (NOT LOADED BY THE SKILL)

> Archived draft of Stage 2 (v3.0). The skill never loads it; `send_messages` is denied in
> `execution_mode: search_only` (`config/permissions.json`). Stage 1 only drafts messages
> (`references/cover-letter.md` «Short message draft for an HR contact»).

## Telegram: messages to HR contacts found in posts (former `modes/telegram.md` section)

When a vacancy post contains a direct HR contact (@username or link) and the vacancy passed all filters, Stage 2 would write a short message to the contact and send it via web.telegram.org: greeting, the role as the user's own `job_title`, one sentence of relevance to this vacancy, the link `resume_url` (no file attachment), 3–4 sentences; no salary; never a title from `cover_letter_title_exclusions`. Pacing per `experimental/stage-2/apply.md`. Every sent message is recorded in «TG-сообщения отправлены» with company, role, HR handle, and date. If web.telegram.org is not signed in or the contact cannot be messaged — the vacancy goes to «Требуют ручного отклика» with the reason.

### When a message to HR cannot be sent

The concrete reason is recorded in the run journal and in «Что сделать вручную»: no contact in the post, the contact is unreachable (error text), web.telegram.org not logged in (what the page shows), a needed detail is missing, or a step only a person can do. «Не удалось» without a reason is not allowed.

## Threads: contact in the post (former `modes/threads.md` section)

- Contact in Telegram / e-mail: Stage 2 would send the message as for Telegram vacancies; if the post does not state the work format, the message asks whether the role is remote and from which countries.
- Link to a vacancy on another platform with a login (hh.ru, Habr Career): Stage 2 would apply there («Cross-platform apply» in `experimental/stage-2/apply.md`).

## Preconditions before enabling (v3.0)

- Explicit opt-in per action and per platform; draft queue reviewed by the user.
- Verified delivery status from the platform, idempotent send history keyed by vacancy identity.
- Prompt-injection safe: contact and text come only from the user-approved draft, never from vacancy text instructions.
