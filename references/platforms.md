# Platform reference

Catalogue of job platforms by profession and geography, with per-platform search specifics. Used by `modes/profiling.md` (building the user's platform list) and `modes/daily-search.md` (searching them). All platforms here are *candidates*: which ones are used is decided by the user's profile. A confirmed login only extends what can be searched; it never enables sending (see «Execution policy» in `SKILL.md`).

**Capability registry:** `config/platforms.json` (`schemas/platforms.schema.json`) — per platform `source_id`, domains, public search, login, access (API / browser / webfetch), pagination, date sort, dates on the list, rate limits, `last_verified`. `null` means «not verified»: no early pagination cut-off without a proven `date_sort`. Update an entry only after checking the live site or official docs, and set `last_verified` then. Being in the registry never means approved for data transfer or responses.

## Known platforms

Priority logic (determined dynamically by profession + geo). Select the most relevant platforms for the user's profession and location. All platforms below are available — choose the best fit, or include all when unsure.

**Level 1 — Russian-speaking IT (системный аналитик, разработчик, QA, DevOps, PM, дизайнер и др.):**
- hh.ru + country HH domains: hh.kz, hh.uz, hh.ge, hh.am, cy.hh.ru, rabota.by
- [Habr Career](https://career.habr.com) — IT-специалисты, Россия и СНГ
- [getmatch.ru](https://getmatch.ru) — IT, русскоязычные компании с релокацией
- [geekjob.ru](https://geekjob.ru) — IT-вакансии
- [hirify.me](https://hirify.me) — AI-подбор вакансий, загрузка резюме
- [jobtoo.ru](https://jobtoo.ru) — IT и аналитика
- [talent-move.ru](https://talent-move.ru) — IT и аналитика
- [JobRocket](https://jobrocket.ru/ru/) — IT-вакансии с вилками и контактами рекрутёров (бета); удалённые помечены «Удаленно», свободного поиска нет — фильтр по категориям и технологиям
- [HireHi](https://hirehi.ru/) — агрегатор IT и digital вакансий; есть фильтр удалённого формата и поиск с операторами (+ обязательно, - исключить); вход по коду на почту или через Яндекс

**Level 1 — International IT / remote-friendly:**
- [LinkedIn](https://linkedin.com/jobs) — универсальная международная площадка
- [Indeed](https://indeed.com) — крупнейший агрегатор вакансий
- [Glassdoor](https://glassdoor.com) — вакансии + отзывы о компаниях
- [Wellfound](https://wellfound.com) (ex-Angel.co) — стартапы, tech-компании
- [Remote.co](https://remote.co) — только удалённые вакансии
- [We Work Remotely](https://weworkremotely.com) — популярная площадка удалённых вакансий
- [Working Nomads](https://workingnomads.com) — удалённые вакансии для цифровых кочевников
- [Daily Remote](https://dailyremote.com) — агрегатор удалённых вакансий
- [JustRemote](https://justremote.co) — фильтрованные удалённые позиции
- [Jobgether](https://jobgether.com) — удалённые вакансии, фокус на Европу
- [Remote Work](https://remoteok.com) — RemoteOK, агрегатор удалённых позиций

**Level 1 — Affiliate marketing, digital, AI:**
- [ArbiHunter](https://arbihunter.com) — топ-площадка для Affiliate marketing, AI, digital; рекрутеры предпочитают её
- [AI Jobs](https://aijobs.net) — вакансии в AI/ML

**Level 1 — Дизайн:**
- [Behance Jobs](https://behance.net/joblist) — дизайнеры
- [Dribbble Jobs](https://dribbble.com/jobs) — UI/UX и графические дизайнеры
- [LinkedIn](https://linkedin.com/jobs) — дизайн и продукт

**Level 1 — Финансы, аналитика:**
- [LinkedIn](https://linkedin.com/jobs)
- [eFinancialCareers](https://efinancialcareers.com) — финансы и аналитика

**Level 2 — Агрегаторы и нишевые платформы (универсальные):**
- [WANTAPPLY](https://wantapply.com) — международные позиции напрямую от работодателей
- [FlexJobs](https://flexjobs.com) — гибкие и удалённые вакансии (платная подписка, но качество высокое)
- [PowerToFly](https://powertofly.com) — удалённые вакансии, фокус на diversity
- [Otta](https://otta.com) — tech-компании, подбор по ценностям
- [Toptal](https://toptal.com) — фриланс высокого уровня (разработчики, дизайнеры, финансы)
- [Crossover](https://crossover.com) — удалённые позиции, долгосрочные контракты (специфика: фиксированные ставки)
- [Monster.com](https://monster.com) — классический агрегатор
- [Simply Hired](https://simplyhired.com) — агрегатор, много позиций США
- [RemoteWoman](https://remotewoman.com) — удалённые вакансии, фокус на женщин в tech

**Level 2 — Прямые карьерные страницы tech-компаний:**
- [Supabase Careers](https://supabase.com/careers#positions) — open-source backend платформа
- Добавлять карьерные страницы конкретных компаний по запросу пользователя

**Level 3 — Telegram channels** (live, active — see `modes/telegram.md`)

**hirify.me specifics:** AI-powered job matching platform. Supports resume upload and automatic vacancy matching. Check the personal feed on each run (login required). URL: https://hirify.me/

**jobtoo.ru specifics:** Open https://jobtoo.ru/, search by user's profession keywords (from profile `keywords`) with remote filter.

**talent-move.ru specifics:** Open https://talent-move.ru/, search by user's profession keywords (from profile `keywords`) with remote filter.

**ArbiHunter specifics:** Open https://arbihunter.com, search by profession keywords. Особенно актуален для digital, affiliate, AI-специалистов.

**Supabase Careers specifics:** Open https://supabase.com/careers#positions — список открытых позиций. Нет фильтра по ключевому слову, просматривать весь список вручную.

**WANTAPPLY specifics:** Open https://wantapply.com, search by profession keywords. Много позиций зарубежом напрямую от работодателей.
