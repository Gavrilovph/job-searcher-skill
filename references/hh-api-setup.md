# Reference: hh.ru access

Three different kinds of access — do not mix them.

| Access | What it gives | Needs | Stage 1 |
|---|---|---|---|
| **Public API** `api.hh.ru` (`GET /vacancies`, `GET /vacancies/{id}`) | search and vacancy details | `HH-User-Agent` header only | ✅ used |
| **OAuth API** (`/me`, `/resumes`, `/negotiations`) | data of the user's account | registered app on dev.hh.ru + user authorisation (token) | ❌ not used: no tokens are requested or stored |
| **Browser** (Cursor browser, logged in by the user) | pages as the user sees them, read-only | the user's own login in the Cursor browser | ✅ read-only; never click response/apply buttons |

## Public API: `HH-User-Agent` header

hh.ru blocks requests without `HH-User-Agent` with HTTP 403 «blacklisted user-agent». This is a permanent policy, retries will not help.

```
HH-User-Agent: JobSearcherSkill/1.0 (<hh_contact_email>)
```

- `<hh_contact_email>` is taken only from the profile field `hh_contact_email`, which the user fills in themselves.
- If it is empty — do not invent or substitute an address. Ask the user once; until then use WebFetch/browser for hh pages and mark the public API as «не проверен (нет hh_contact_email)» in the source ledger.

Profile fields:

```yaml
hh_contact_email: ""      # contact email for HH-User-Agent (user-provided)
hh_client_id: ""          # optional, only if the user registered an app on dev.hh.ru
```

## OAuth (not used in Stage 1)

Registering an app on dev.hh.ru and authorising it would allow reading the user's resumes and negotiations. Stage 1 does not request, store or use OAuth tokens. If the user registers an app on their own, the description must state read-only personal use: search vacancies, read vacancy details. Submitting responses (`POST /negotiations`) is outside Stage 1 (see `experimental/`, never loaded).

## «blacklisted user-agent»

1. The request had no `HH-User-Agent` or a default one.
2. Add the header to every request to `api.hh.ru`.
3. If `hh_contact_email` is empty — see above; do not retry without it.
