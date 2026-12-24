# Brand Monitor

Brand Monitor finds people impersonating a brand online and helps you take them down. It looks
for lookalike domains, clone sites, fake social media accounts, fake apps, fake customer-care
numbers and recruitment-fee scams. It scores each one with rules you can trace, alerts the team
when something matters, and prepares the takedown reports.

It's a multi-tenant SaaS with its own invite-only sign-in, and Postgres row-level security keeps
every organization's data apart. The live test brand is Jambojet (`jambojet.com`).

| Doc | What's in it |
|---|---|
| `README.md` (this file) | How it works, every feature, local setup |
| `DEPLOYMENT.md` | Hosting (Vercel + Dokploy VPS), environment, operations, incidents |
| `ARCHITECTURE.md` | "As built" summary at the top, then the original design (partly outdated) |
| `ROADMAP.md` | Detection gaps compared with enterprise tools, and the phased plan to close them |
| `CLAUDE.md` | Working notes and conventions for AI-assisted development |

---

## How it works

```
 FINDING SOURCES                              PER-FINDING LOOP                     OUTPUT
 ───────────────                              ────────────────                     ──────
 Domain discovery (typos, keywords)  ─┐
 Certificate Transparency (LE logs)   │                                       ┌─> Alerts: email,
 Newly-registered-domain feed         │       ┌──────────────────────────┐    │   in-app, webhook
 Phishing feed (phishunt.io)          ├──────>│ Finding (domain/url/     │    │
 App Store + Google Play              │       │ social), status "new"    │    ├─> Threat feed and
 Social search (Tavily)               │       └────────────┬─────────────┘    │   finding page
 Web search (Tavily)                  │                    v                  │
 Manual submission                    │       ┌──────────────────────────┐    ├─> Takedown kit +
 Public scam-report form             ─┘       │ Recheck job (scheduled)  │────┤   tracker
                                              │  RDAP/WHOIS, DNS, IP host│    │
                                              │  page scan + screenshot  │    └─> Post-takedown
                                              │  contacts/payment details│        watch
                                              │  visual + favicon match  │
                                              │  deterministic score     │
                                              └──────────────────────────┘
```

1. **Sources create findings.** Each source (below) creates a bare, unscored *finding* when it
   sees something new. A finding has a `type` (`domain`, `url` or `social`) and a free-text
   `source` (`discovery`, `ct_log`, `nrd`, `nrd_hagezi`, `isc_recent`, `phish_feed`, `app_store`, `google_play`,
   `social_search`, `web_search`, `manual`, `public_report`).
2. **The recheck job enriches and scores it.** Every 5 minutes a dispatcher picks up findings
   that are due and runs `pipeline/recheckJob.ts` on each: registry lookup, DNS, hosting
   provider, a headless browser scan with screenshot, contact/payment extraction, favicon and
   visual matching, then a rule-based score. The first real score usually lands within minutes.
3. **Rechecks repeat on a cadence.** A finding is rechecked every 20 minutes in its first 3 days,
   every 2 hours until day 7, then daily. Dormant domains (parked or "not deployed yet") stay at
   hourly at most, so the moment one goes live is caught. False positives stop being rechecked;
   resolved findings don't (post-takedown watch).
4. **Changes fire alerts.** After each recheck, `queue/alertDispatch.ts` compares the result with
   the org's alert rules and sends email, in-app and webhook alerts.
5. **Analysts triage and take down.** The web app shows a triage-first overview, the threat feed
   and a finding page with the evidence, the takedown kit and the tracker.

The score is deterministic: every point comes from a named rule, shown as "why this score". The
AI only *explains* a score after the fact and never sets one.

### Background jobs

Jobs run on pg-boss (a Postgres-backed queue) inside the API process. The schedules are
registered in `apps/api/src/queue/dispatch.ts` and the queues are declared in `queue/boss.ts`.

| Job | Schedule | Scope | Code |
|---|---|---|---|
| Domain discovery | every 4h, or on demand | per brand | `pipeline/discoveryJob.ts` |
| Recheck (enrich + score) | dispatcher every 5 min, then per finding cadence | per finding | `pipeline/recheckJob.ts` |
| CT log monitor (names tiles) | every 5 min | global | `pipeline/ctMonitorJob.ts` |
| App Store + Google Play | every 4h | per brand | `pipeline/appStoreMonitorJob.ts` |
| Newly-registered domains (whoisds and SANS ISC every 6h, hagezi once a day) | every 6h | global | `pipeline/nrdMonitorJob.ts` |
| Phishing feed | hourly | global | `pipeline/phishFeedMonitorJob.ts` |
| Social + web search | daily (or on demand, 3/org/day) | global | `pipeline/socialSearchMonitorJob.ts` |
| Fact-check search | weekly | global | same job, separate schedule |

`GET /health/jobs` reports when each job and each source last succeeded and flags stale ones.
UptimeRobot watches it in production.

---

## Features

### 1. Finding sources

**Domain discovery** (`pipeline/permutations.ts`, `discoveryJob.ts`). Generates candidate domains
and keeps the registered ones (DNS check):
- typos and homoglyphs of the brand name (`jarnbojet.com`, `jambojеt.com` with a Cyrillic `е`)
- the exact brand name on other TLDs (`jambojet.site`)
- brand + keyword compounds in 4 arrangements (`bookjambojet.com`, `jambojet-booking.xyz`)
- keyword-brand-keyword for every pair of keywords, high-risk TLDs only (`flyjambojetkenya.store`)
- **paired keywords**: keywords marked "paired" (`concat_term_core`, max 8 per brand) are also
  combined with each other around the brand (`flybookjambojet.xyz`). 6 paired keywords add about
  1,440 candidates (~6k DNS queries) per run, so keep the list to words attackers actually use.

The brand's own allowlisted domains are always excluded. Keywords are edited under
**Brands**.

**Certificate Transparency** (`lib/ctNamesTiles.ts`, `pipeline/ctMonitorJob.ts`, since
2026-11-21). Every 5 minutes, reads every certificate name newly logged to the CT logs that
publish *names tiles* (a names-only copy of each 256-entry tile, ~24 bytes per entry) and flags
hostnames containing the brand name or a misspelling (same matcher as the new-domain feeds),
source `ct_log`. A certificate is usually logged before a phishing site goes live, so this is the
fastest domain source, and it also catches lookalike subdomains on platforms that issue per-site
certificates. Which logs: `CT_LOG_OPERATORS` (default Let's Encrypt = Sycamore + Willow, all
current shards; measured ~0.7 GB/day and ~60 s per run from Nairobi; Let's Encrypt saw ~70% of
all newly logged names in a sample). `all` adds every operator that serves names tiles (Geomys,
IPng, Microsec, GoDaddy, HARICA; ~3 GB/day, ~84%). Google, Sectigo and the older RFC 6962 logs
don't serve names tiles and aren't read. Progress per log is kept in `ct_log_cursors`, so a
failed or slow run resumes where it stopped; a new log starts at its current end, and a backlog
over 20,000 tiles (a long outage) is skipped. Failures are logged as `[ct-tiles] …` and
`ct_log` goes stale on `/health/jobs` after 1h without any log answering. This replaced the
crt.sh search, which was down far more often than up.

**Newly-registered-domain feed** (`lib/nrdFeed.ts`). Every 6 hours, downloads whoisds.com's free
daily list of new registrations and flags any domain containing the brand name or one of its
misspellings (≥6 characters). Any TLD, no certificate needed. **It's a sample**: the free list
is capped at 70,000 domains a day, so it misses most registrations.

**hagezi/nrd list** (`lib/hageziNrd.ts`, same job, since 2026-11-21). Once a day after hagezi's
08:00 UTC rebuild, streams its free list of every domain registered in the last 7 days (~3M
names, ~48 MB, ~390k a day across ~890 TLDs including `.ke`; built from Stamus Labs' feed) and
matches it the same way, source `nrd_hagezi`. On its first run it found `flyjambojetdeals.online`
and `jambojetonlinebooking.site`. It's one maintainer's project and Stamus warns of lags of a
few days, so whoisds stays on as well. A download failure or a suspiciously short file (under
100k lines) is logged as `[nrd-hagezi] … failed` and the source goes stale on `/health/jobs`
after 48h. Commercial-use terms of the underlying Stamus data aren't stated.

**SANS ISC recent domains** (`lib/iscRecentDomains.ts`, same job, since 2026-11-21). The SANS
Internet Storm Center publishes every domain it first saw the previous day, compiled from CT
logs and ICANN zone files (~335k a day, gTLDs only, so no `.co.ke`), as one ~3 MB gzipped file
refreshed hourly. Read every run and matched the same way, source `isc_recent`. Because part of
it comes from CT, it overlaps with the CT monitor but also covers certificates in Google and Sectigo logs. Set `ISC_CONTACT` so ISC can identify our
client in the User-Agent, as it asks. Terms: an ISC diary (2025-11-05) allows commercial use
with attribution and no resale, but the API page links a non-commercial licence, so this is
still to be confirmed with ISC. Data courtesy of the SANS Internet Storm Center.

**Phishing feed** (`lib/phishFeed.ts`). Every hour, downloads phishunt.io's public feed of active
phishing URLs (CC0, ~800 URLs, aggregating OpenPhish, PhishTank, urlscan, Google Safe Browsing
and TweetFeed). Matches the brand anywhere in the URL, host *or path*, so phishing on shared
hosting (`*.pages.dev`, `sites.google.com/...`) is caught. Other free feeds were ruled out on
2026-10-19 (commercial-use bans, closed sign-ups, wrong content).

**App Store and Google Play** (`lib/appStoreSearch.ts`, `lib/googlePlaySearch.ts`). Every 4 hours,
searches Apple's iTunes Search API and Google Play's Kenya store. Flags apps whose title or
publisher resembles the brand (one-letter typos and digit look-alikes count) and that aren't on
the brand's official list. Google Play has no search API, so it uses the unofficial
`google-play-scraper` package. That sits outside Google's terms and breaks when Google changes its
pages; failures show as a stale `google_play` source on `/health/jobs`. Official apps are added
as store links under **Brands → Official accounts**.

**Social accounts** (`pipeline/socialFindings.ts`, needs `TAVILY_API_KEY`). Once a day, web
searches through Tavily restricted to Facebook, Instagram, TikTok, X, Telegram and YouTube:
- 4 brand searches (one in Swahili: "tiketi ofa bei nafuu")
- 2 searches for contact numbers already found on the brand's high/critical findings, rotating
  through them, so a scam number found on a clone site leads to the social accounts using it

A result becomes a `social` finding only if it isn't an official account and either the handle
or display name looks like the brand (`@fly.jambojet`, `jambotjet01235`, "Jambo Jet Airline"),
or the post gives a phone/WhatsApp/M-Pesa number that isn't the brand's, or it asks job
applicants for a fee. The finding is the **account** (canonical profile URL,
`lib/socialUrls.ts`). The post, title and snippet are stored as evidence. A post with no
identifiable account is kept as its own finding when it names the brand and shows a foreign
number. **Social findings are never scanned**: platforms block automated access and forbid
scraping, so rechecks re-score the stored evidence without touching the network.

**Web search** (`pipeline/webSearchFindings.ts`, same daily job). 3 Tavily searches of the whole
web (excluding the brand's own domains) for scam *content* rather than lookalike names:
`"<brand> customer care number"`, `<brand> recruitment cabin crew jobs` and a booking pitch. A
non-social hit becomes a finding (then scanned and scored like any URL) only when it names the
brand **and** shows a foreign number, or its site name resembles the brand (including free
builders such as `sites.google.com/view/...`), or it asks applicants for a fee. Everything else
is dropped. A clone on an unrelated name whose search snippet shows none of these is still
missed.

**Search budget.** Tavily's free plan gives 1,000 searches a month with no card. One brand uses
about 276 a month. `TAVILY_MONTHLY_CAP` (default 900) stops searching before the free allowance
runs out; usage shows on `/health/jobs`.

**Manual submission.** "Add a suspicious link" on the Overview page. A bare domain gets full
domain enrichment. A URL with a path (a specific profile or page) is scanned and scored as that
exact page without domain checks, since registration facts about someone else's platform say
nothing about one fake page on it. A social link becomes a social finding. All stay on the normal
recheck cadence.

**Public scam reports** (`routes/publicReports.ts`, `/report/<token>`). Owners and admins create
a per-brand public link (rotate or turn off anytime) to share with customers. The form takes a
link and/or a phone/WhatsApp number plus a description, with no login.
- A link becomes a finding (source `public_report`) and is scanned, max 30 report-triggered scans
  per brand per day. `wa.me` links, non-channel `t.me` links and the brand's own site are never
  scanned.
- Numbers, and any numbers in the description, are matched against contact details already found
  on findings, so "they called me from 0712…" links to the clone sites using that number.
- Each report raises an in-app notification, and the finding page lists its reports.
- Spam protection: Cloudflare Turnstile when configured, a honeypot field and 5 reports/hour per
  IP. Only what the reporter typed and an optional email are stored, no IP or device data.
  If the Turnstile widget can't load (a network filter or browser extension blocking
  `challenges.cloudflare.com`), the form says so and suggests another network or browser. A setup
  error (Turnstile's 110xxx codes, e.g. 110200 = this domain isn't on the widget's hostname list) says
  it's on our side instead (`lib/turnstileErrors.ts`). The
  access-request form also offers `NEXT_PUBLIC_CONTACT_EMAIL` when set.
- This and the access-request form (below) are the only unauthenticated write routes.

### 2. What each recheck collects

**Registration intelligence** (`lib/rdap.ts`, `lib/whois.ts`). Registrar, created / last-changed
/ expiry dates, EPP status codes (`clientHold` shows as "Suspended at registry") and the
registrar's abuse contact, over RDAP with WHOIS as fallback. The hosting provider and its abuse
contact come from IP RDAP, re-queried only when the IP changes. `.co.ke` and similar ccTLDs often
return nothing; the finding is still created, just without an age signal.

**Registration & site history** (`pipeline/registrationChanges.ts`). Changes between scans
(registrar, nameservers, last-changed date, status, expiry, IP) are kept on the finding page.
Registrar, nameserver and status changes fire a `registration_changed` alert. This
catches a dormant domain being re-armed before its website comes back. Grace-period codes
(`addPeriod`, `renewPeriod`, `autoRenewPeriod`, `transferPeriod`) coming and going don't alert,
and neither does the last-changed date on its own (it's listed alongside a real change). A registry
hold (`clientHold`/`serverHold`) appearing sends "suspended by the registrar"; its removal sends
"suspension lifted".

**Gone sites** (`lib/siteGone.ts`). A domain on registry hold, or one that resolved before and
failed two DNS lookups in a row, is scored low (`DOMAIN_SUSPENDED` / `DOMAIN_UNRESOLVED` cap the
score at 29), shows as **Suspended** / **Offline** instead of the last scan's "Live", and leaves the
Needs action view (it stays under its status's own view). It keeps being rechecked; if it comes back
it re-scores and alerts as usual.

**Website scan** (`apps/scanner`, Playwright in Docker). Loads the page in headless Chromium,
takes a screenshot and detects login and payment forms and parked pages. It also returns link
targets, up to 50k characters of text and contact links found only in the site's own JavaScript
(`scriptLinks.ts`), such as a WhatsApp link a fake booking flow opens on "Book Now". The saved
screenshot gets a drawn address bar with the final URL and the capture time in UTC
(`lib/addressBar.ts`), so it stands as evidence.

**Contact & payment details** (`lib/indicators.ts`). Extracts phone numbers (Kenyan numbers
normalized to `+254…`), WhatsApp links, M-Pesa paybill/till numbers, emails, Telegram handles and
crypto wallets. The brand's own contacts (read from its homepage, cached 45 days) and emails at
its own domains are ignored. **A value shared by two findings links them**: the finding page
lists every other finding using the same number, which is the strongest "same operation" signal.
Known gap: jambojet.com serves the scanner a blank page, so Jambojet's own numbers aren't captured
yet (retried every 6h).

**Brand matching** (`lib/favicon.ts`, `lib/visualSimilarity.ts`). Compares the favicon hash with
the brand's, and a regional perceptual hash of the screenshot with the brand's real site (the
"visual reference" under **Brands**).

**Campaign correlation** (`pipeline/correlation.ts`). Groups findings registered at the same
registrar within 7 days, per brand.

### 3. Scoring

Additive and deterministic (`pipeline/scoring.ts`). Severity comes from the total:
**low** < 30 ≤ **medium** < 60 ≤ **high** < 80 ≤ **critical**. The finding page shows the
breakdown from the latest scan; older scans are kept underneath but not shown.

| Rule | Points | When |
|---|---|---|
| `PHISH_FEED_LISTED` | +60 | Listed by public phishing feeds (worded "reported", not "confirmed") |
| `APP_STORE_IMPERSONATION` | +60 | App name/publisher resembles the brand and it isn't an official app |
| `SOCIAL_HANDLE_IMPERSONATION` | +40 | Social account name resembles the brand, not an official account |
| `DOMAIN_SIMILARITY_HIGH` | +30 | Brand name verbatim plus keywords, or ≥85% similar |
| `DOMAIN_AGE_LT_24H` / `_7D` / `_30D` | +30 / +20 / +10 | Domain registered recently |
| `SOCIAL_CONTACT_DETAILS` | +30 | Social post gives a number that isn't the brand's |
| `RECRUITMENT_FEE` | +30 | Names the brand, offers jobs and asks applicants for a fee (`lib/recruitmentScam.ts`, English and Swahili) |
| `HOMOGLYPH_MATCH` | +25 | Confusable characters imitate the brand |
| `BRAND_NAME_ON_PAGE` | +25 | Page title or text uses the brand's name (catches redesigned clones) |
| `PUBLIC_REPORT` | +15 / +25 | Reported by 1–2 / 3+ members of the public |
| `SHARED_INDICATOR` | +20 | Shares a number, wallet or email with another finding |
| `DOMAIN_SIMILARITY_MEDIUM` | +15 | 60–85% similar to the brand |
| `FAVICON_MATCH` | +15 | Same favicon as the brand |
| `PAYMENT_DESTINATION` | +15 | Names the brand and asks for payment to an M-Pesa number or wallet |
| `LOGIN_FORM_DETECTED` | +15 | Login form on the page |
| `PAYMENT_FORM_DETECTED` | +15 | Payment form or language on the page |
| `VISUAL_SIMILARITY_MATCH` | +10 | Screenshot resembles the brand's real site |
| `HIGH_RISK_TLD` | +10 | TLD with elevated abuse history |
| `PARKING_PAGE_DEDUCTION` | −10 | Parked or for-sale page |
| `OWN_DOMAIN_DEDUCTION` | −40 | One of the brand's own domains |
| `DOMAIN_SUSPENDED` | caps at 29 | Domain on registry hold (`clientHold`/`serverHold`) |
| `DOMAIN_UNRESOLVED` | caps at 29 | Domain resolved before, now fails two lookups in a row |

Social findings use the two social rules in place of the domain-name rules.

### 4. Alerts

Every org gets five rules on creation. Owners and admins edit them under **Settings → Alerts**:
on/off, channels and threshold, one rule per kind (`routes/alertRules.ts`).

| Kind | Fires when | Default |
|---|---|---|
| `severity_threshold` | A finding's severity crosses into the threshold | on, high |
| `website_activated` | A dormant domain starts serving real content (once per finding) | on |
| `registration_changed` | Registrar, nameservers or status change (not grace periods or the last-changed date alone); says so when a registry hold is placed or lifted | on |
| `site_reactivated` | A taken-down site comes back | on |
| `public_report` | Someone submits the public report form (in-app only) | on |
| `new_finding` | Any new finding at or above a severity | off, created when first enabled |
| `score_increase` | Score jumps by at least N points | off, created when first enabled |

**Channels:**
- **In-app**: the bell icon and `/notifications`.
- **Email**: plain SMTP to every member, unless a member has personally filtered it out (below).
- **Webhook**: configured under **Settings → Webhook**. HTTPS to a public host only, signed
  with a secret (shown to owners and admins, can be rotated), with a "send test" button.

**Per-member notification preferences** (`/settings/notifications`): the rules above decide
whether an alert fires for the org at all; this decides whether a given member sees it in-app or
gets the email -- which brands to be notified about (none picked = every brand, the default for
everyone until they customize it), and which alert kinds to personally mute. No row =
no customization = sees and gets everything the org's rules allow, same as before this existed.
`Notification.brandId`/`kind` are set at creation (denormalized, so filtering doesn't need to
join through findings); `NotificationPreference` holds each member's choices
(`lib/notificationPreference.ts`). One known gap: a notification's "read" state is still
org-wide, not per-member -- unaffected by this, but worth knowing.

**Admin control over notifications**: owners and admins get an "Organization defaults" section
at the top of `/settings/notifications` -- a default brand/muted-kind filter applied only to a
member with no preference row of their own, plus "locked" alert kinds that are always muted for
everyone, with no override possible (unioned into every member's effective muted kinds
regardless of their own choice). An owner/admin can also edit any one member's preference
directly, from **Team** (bell icon on a member row → `/team/[userId]/notifications`), using the
same component pointed at a different endpoint. `NotificationPolicy` holds the org-wide row
(one per org, like `WebhookConfig`); `effectivePreference(pref, policy)` combines a member's own
row (or the org default, if they have none) with the locked kinds into what actually gets used
for both the in-app list and email delivery (`lib/notificationPreference.ts`).

The parked-page detector sometimes misreads one scan of a live site, so alerts are debounced:
`website_activated` fires only once per finding, and "down" needs two consecutive scans.

### 5. Triage and investigation

- **Lifecycle**: `new → investigating → confirmed / false_positive → resolved`, plus an
  assignee, tags and a threaded notes log on the finding page. Bulk actions on the threat feed.
- **AI explanation** (`lib/aiExplain.ts`): "Generate AI explanation" asks an LLM to explain the
  score and evidence in plain English. Any OpenAI-compatible API works; the default is Google
  Gemini's free tier, with `AI_MODEL` as a fallback chain. Cached per scan and capped at
  `AI_EXPLANATION_DAILY_LIMIT` per org per day (default 100).
- **Related findings**: the same contact details or the same registration campaign.
- **CSV export**: every finding matching the current filters and sort (max 5,000), with
  registrar, IP, hosting org, assignee and a link back. Cells starting with `= + - @` are escaped
  so attacker-chosen URLs can't run as spreadsheet formulas.

### 6. Takedowns

- **Takedown kit** (`lib/takedownKit.ts`): every reporting channel that applies to the finding,
  each with a ready-to-send message built from the evidence (URL, registration, host, score
  reasons, numbers, screenshot link). Channels: registrar abuse email (asking for `clientHold`;
  ICANN Lookup when the registry gave no contact), hosting provider (Vercel/Cloudflare web forms
  or the host's abuse email), Google Safe Browsing, Safaricom 333 SMS for Kenyan numbers,
  WhatsApp in-app report per number, KE-CIRT/CC, and the platform's impersonation form for
  social findings. **Nothing is sent automatically**; the analyst sends each one.
- **Automatic reporting, setup only** (Settings → Automatic reporting;
  `routes/takedownAutomation.ts`, step 1 of `TAKEDOWN_AUTOMATION_PLAN.md`). Websites only, never
  social. Nothing is sent automatically yet: this step stores what the sending step will need.
  - *Sender mailbox*: the org's own Microsoft 365 (Graph, app-only, scoped to one mailbox with RBAC
    for Applications), Google Workspace (Gmail API, service account with domain-wide delegation) or
    SMTP server (public address, TLS required), with From name, Reply-To, an archive BCC and a
    signature (`lib/orgMailer.ts`). Credentials are encrypted with `AUTH_ENCRYPTION_KEY` and never
    shown back. A sender counts as working only after a test send of its current settings
    (owner/admin, 20 a day). SPF/DMARC check of the sender domain.
  - *Authorization*: signatory, title, contact, brands covered, validity dates, plus uploaded
    letters of authorization / trademark certificates (PDF/PNG/JPEG, 5 MB, stored in the database
    with a SHA-256). Records are never edited, only revoked and replaced.
  - *Switches*, all needed (`lib/takedownAutomation.ts` lists what's missing): `AUTO_TAKEDOWN_ENABLED=1`
    on the server, a platform admin's allowance (`/admin` org page, refused without an authorization
    in force), a tested sender, an authorization in force, the owner's switch, no "Stop all sending"
    (analyst and up can stop, only an owner resumes), monitoring not paused, the brand switch on.
  - Every change and test send is in the org's history (`takedown_automation_events`).
- **Report templates** (Settings → Report templates; `lib/reportTemplates.ts`,
  `routes/reportTemplates.ts`, step 2). One template per channel (registrar, hosting provider,
  national CERT, blocklist web-form text) and message kind (first report, follow-up, escalation),
  for all brands or one brand, per language (falls back to English, then to the built-in text).
  Placeholders like `{{registrar.name}}`, `{{domain.defanged}}`; three locked ones a template can't
  be saved without: `{{reportRef}}` in the subject (`[BM-XXXXXXXX]`, for matching replies),
  `{{evidence}}` (URL, reasons, registrar + IANA ID, dates, nameservers, IP/host, UTC timeline,
  contact details, screenshot) and `{{signature}}` (sender signature, who authorizes it, company
  details). Analysts save drafts; owners/admins publish them; earlier versions are archived, never
  edited. Preview against a real finding (or made-up data) and "send test to me". Company details
  and a disclaimer are set once per org. Placeholders are filled in one pass, so text from a scanned
  page can't inject another placeholder.
- **Report drafts** (finding page, websites only; `routes/reportDrafts.ts`): "Prepare report"
  renders the published template with the finding's data into a draft (`takedown_actions`, status
  `draft`), addressed by the recipient rules below and showing which rule chose them. Analysts edit
  recipients, subject, body and attachments (latest screenshot, documents of the authorization in
  force), save, rewrite from the template, copy, or send a test to themselves only. The `[BM-...]`
  tag must stay in the subject. There is no real send yet: that comes with the dispatcher (step 4).
  Test sends (sender, template, draft) share a limit of 20 a day per org.
- **Report recipients** (Settings → Report recipients; `lib/recipients.ts`,
  `routes/reportRecipients.ts`, step 3). A report goes to the most specific enabled entry in the
  **contact book** for its channel (registrar IANA ID > registrar/host name contains > domain ending
  > every report; the org's own entry wins a tie with the platform's), else to the abuse contact in
  the registry record (domain RDAP/WHOIS for registrars, IP RDAP for hosts), else nobody: a manual
  task, never a guess. An entry says email (addresses), web form (a manual task, with the link and
  instructions shown on the draft) or don't report here, and optionally the recipient's language.
  The **platform contact book** (`/admin/contacts`, audit-logged; the app role can only read it) is
  shared by every org and starts with GoDaddy (form only), Cloudflare and Vercel (forms) and the
  Safe Browsing and Netcraft blocklist forms. Each org has its own book (e.g. its national CERT:
  there is no built-in CERT any more), **always-also-send-to** addresses per channel (e.g. Cc legal),
  a **never-send-to** list (addresses or `@domain`, any field; bounces will be added there in step 5)
  and **redirect mode** (owner only: every report delivered to one address of theirs instead; used by
  the sender in step 4). The org's own domains (brand domains and the sender's) are never a report's
  To; copies to them are fine. Drafts refuse recipients that break these rules.
- **Sending** (step 4; `lib/takedownPolicy.ts`, `lib/takedownSend.ts`, `pipeline/takedownDispatch.ts`,
  queue `takedown-dispatch` every 5 min). Every 5 minutes, for each org with automatic reporting on and
  every switch on, the dispatcher prepares a first report on each channel whose **mode** isn't off
  (*approval*: an analyst sends it; *delayed*: sent after the **veto window**, default 6h, unless
  cancelled; *automatic*: sent at once) for every website finding that **qualifies**: live on 2 scans
  in a row (`findings.live_streak`), a screenshot from the last 24h, not dismissed or the org's own
  domain, and either confirmed by an analyst or at the policy's severity (default critical) with a
  fraud signal from the latest scan (login form, payment form/details, shared contact details, scam
  pattern; visual match optional). One report per finding and channel until the site comes back
  (`findings.last_reactivated_at`); a cancel counts. Web-form-only recipients become **manual tasks**.
  **Stages**: *shadow* (default, 14 days: reports are recorded, never sent; analysts mark them right or
  wrong) → *redirect* (sent to the org's redirect address only) → *live* (going live is refused before
  the shadow period ends). The UI calls *shadow* "Test: prepare only", *redirect* "Test: send to
  yourself" (the redirect address is the "test address"), and the veto window "hold before sending". At send time everything is checked again: switches off, stop-all, pause or
  a **cap** (25/day per org, 5/day per recipient) put a report on hold; a dismissed or down finding, or
  one that no longer qualifies, skips it. A send creates the tracker row (`Takedown`, reference =
  the `[BM-…]` tag). Analysts approve/send, cancel, retry and close manual tasks on **/takedowns**
  (tabs: needs approval, sending soon, manual tasks, failed, test mode, sent, cancelled) or on the
  finding's Takedown tab. Alerts: the `takedown_activity` rule (in-app; email to owners/admins when a send fails).
  Nothing runs unless `AUTO_TAKEDOWN_ENABLED=1`.
- **Replies, follow-ups, escalation, completion** (step 5; `pipeline/takedownReplies.ts`,
  `lib/replyParsing.ts`). With **Read replies** on (owner; Microsoft 365 needs `Mail.Read`, Google
  Workspace `gmail.readonly`; not for SMTP senders) the dispatcher reads the sender's inbox every 10
  minutes and matches messages to reports by the `[BM-…]` tag: a reply is stored on the finding, the
  takedown becomes *acknowledged* and the recipient's ticket number replaces our tag as its reference;
  a bounce marks the report bounced and puts the address on never-send-to for 30 days; out-of-office
  notes are ignored. It never answers a registrar. **Follow-up**: a live report with no reply after
  2 days (setting) and the site still up gets one follow-up to the same recipients. **Escalation**: still
  up after 5 days, the next channel (registrar → hosting provider → CERT) gets an escalation report,
  if that channel is on. Both go through the channel's mode. **Completion**: sites with open takedown
  requests are now under the post-takedown watch too; once confirmed down (2 down scans), their open
  takedowns are marked completed and unsent reports skipped. A comeback fires `site_reactivated` and a
  new reporting cycle starts.
- **Cloudflare abuse API** (step 6; `lib/cloudflareAbuse.ts`). An owner can connect the org's Cloudflare
  account (account ID, API token with *Trust and Safety Write*, reporter name/email, whether the host and
  the site owner see the reporter; default: host yes, owner anonymous). It works only for accounts with
  Cloudflare's *abuse-reports* entitlement (Enterprise by default, others ask Cloudflare); "Check
  connection" reads the account's reports and submits nothing. Once the check passes, host reports for
  sites behind Cloudflare are submitted by API (`abuse_phishing`, the finding's URL, the report text as
  justification) instead of being a web-form task; Cloudflare's reference becomes the tracker reference.
  In redirect mode the text is emailed to the redirect address instead. NetBeacon and Netcraft are not
  integrated (their terms for a multi-org service aren't confirmed): they stay web forms in the contact book.
- **Results** (step 7; Takedowns → Results, `GET /api/takedown-metrics`, `lib/takedownMetrics.ts`): for the
  last 30/90/365 days, reports sent to real recipients (redirect-mode tests excluded) with how many were
  answered, taken down (tracker completed) or rejected, and the median time to first reply and to
  takedown, in total and per channel, registrar and hosting provider. Computed from the org's own
  reports, replies and tracker rows only.
- **Tracker**: log each request (provider, ticket reference, notes) with its own status
  (`requested → acknowledged → completed / rejected`). "Mark as reported" in the kit logs a row
  per channel, so you can see which channels actually work. A warning shows when a takedown is
  marked completed but the site is still live: content removal without a registrar suspension
  leaves the domain with the attacker.
- **Post-takedown watch** (`pipeline/takedownWatch.ts`): resolved and taken-down findings keep
  being rechecked. Once two consecutive scans show the site down (no DNS, parked, or HTTP
  404/410/451), seeing live content again fires `site_reactivated`, logs it in the history and
  moves a resolved finding back to `new`. Prompted by `flyjambojet.org`, which was taken down in
  September 2026 and came back in October.

### 7. Brand awareness

- **Mentions feed** (`/mentions`, `pipeline/brandMentions.ts`): social posts from the same
  searches that name the brand but aren't threats (news, complaints, promotions, chatter). No
  extra search credits. One AI call after each run labels up to 25 new mentions with a category
  and sentiment. Every stored mention is re-checked against the current threat rules each run,
  and one that now counts as a threat moves to the threat feed. It's a sample (~30–40 posts a
  run), not full social listening. Shows Tavily's detected publish date when it has one
  ("Posted …"), falling back to our own discovery time ("Found …") when it doesn't — the two are
  never conflated (`BrandMention.publishedAt`, `lib/tavily.ts`'s `include_published_date`). A
  14-day volume chart above the list, stacked by sentiment, buckets each mention by its
  best-known actual date -- real publish date first, discovery time otherwise
  (`lib/mentionTrend.ts`). After each run, a baseline-relative check compares today's mention and
  negative-sentiment counts against the trailing 14-day average and sends an in-app notification
  on a real spike -- not a fixed threshold, and not before a brand has enough history to have a
  baseline at all (`lib/mentionSpike.ts`, `pipeline/socialSearchMonitorJob.ts`). Each mention can
  carry free-text tags for organizing (no assignment or status, keeping the feed read-only by
  design) -- added, removed and normalized (trimmed, deduped, capped) through
  `PUT /api/mentions/:id/tags` (`lib/mentionTags.ts`).
- **Fact-checks**: once a week, one search per brand on pesacheck.org. A new article about the
  brand raises an in-app notification (no finding; the article isn't the threat).

### 8. Web app

**Layout and design system** (console redesign, `UI_REDESIGN_PLAN.md`). Dark by default, with a light
toggle in the top bar and the account menu (remembered per browser, applied before the first paint).
Signed in, every page sits in one shell (`components/shell/`): a sidebar grouped as *Monitor*
(Overview, Threats, Mentions, Compare), *Respond* (Takedowns, Public reports), *Configure* (Brands, Settings,
Team) and, for platform admins, *Platform* (Admin panel); a top bar with the **brand switcher** (every
page shows the brand picked here), **search** (Ctrl/Cmd+K: any threat by domain, URL or handle, or any
page), the **notifications** bell (latest alerts, mark all read) and the account menu (account and
security, theme, switching organization, sign out). On phones a bottom bar holds Overview, Threats,
Takedowns and More. Signed out: the landing page (`/`, `components/landing/Landing.tsx`; "Request
access" opens the `/request-access` form; a visitor with a session goes
straight to the Overview), the sign-in pages (`components/AuthCard.tsx`) and the public scam-report form
(always light, because a brand's customers see it). Theme tokens are in `app/theme.css` (shadcn-style
names plus severity colours), components in `components/ui/` (built on Radix: dialogs, menus, tabs,
switches, toasts, in-page confirmations) and `components/threat/`. Charts (Compare page) are Recharts,
themed from the same tokens plus a fixed categorical palette (`--series-1..6`) for brand identity.
Domains, URLs and IPs are set in IBM
Plex Mono with look-alike characters (`acmeaír`, `jamb0jet`) highlighted.

| Page | What it shows |
|---|---|
| **Overview** (`/dashboard`) | Summary strip (open threats by severity and how many are live, new this week with a 14-day trend, decisions waiting on you, sites taken down in 30 days with the median time), **Needs a decision** (open high/critical, untriaged first, with Confirm / Dismiss and Undo), takedowns waiting on you, source health, activity. Buttons: Run discovery, Search social & web, Add a suspicious link. |
| **Threats** (`/threats`) | The triage queue. Saved views with counts (Needs action, New, Investigating, Confirmed, Resolved, Dismissed, All), filters in the URL (search, severity, type, brand, assignee), sorting, paging, CSV export. Each row shows the main score reason and whether the site is live, parked, offline or suspended. Needs action leaves out sites that are gone (suspended or no longer resolving). On desktop a row opens a **side panel** (screenshot, why this score, key facts, decision buttons); keyboard: j/k move, Enter open, x select, c confirm, d dismiss, o full page, Esc close. Selected rows get a bulk bar (status, assignee). Phones get stacked rows. |
| **Threat page** (`/threats/[id]`) | Sticky header with severity, score, status, live state and the decision buttons (a bottom bar on phones), then tabs, linkable with `?tab=`: **Evidence** (screenshot or social post, AI explanation, public reports, why this score, triage with status / assignee / tags / notes, key facts), **Infrastructure** (registration, DNS, hosting, website, abuse contacts), **Related** (shared contact and payment details, same-registrar campaign), **History** (registration and site changes, evidence), **Takedown** (send a report: pick who to report to, prepare, review, edit and send from your mailbox; and the takedown log: the report-it-yourself kit and request outcomes). |
| **Takedowns** (`/takedowns`) | Summary strip, a banner when automatic sending is off and why, tabs (Needs approval, Sending soon, Manual tasks, Failed, Test mode, Sent, Cancelled, Results) in the URL, and a table with a side panel per report: its text, the conversation so far, and every action its state allows (approve and send, send now, cancel, retry, mark reported, test to yourself, Right / Wrong for test-mode reports). Results: who answers and how fast, per channel, registrar and host. |
| **Mentions** (`/mentions`) | Non-threat brand mentions for the selected brand: 7-day summary with the sentiment split, platform, category and sentiment filters, paging. |
| **Compare** (`/compare`) | Every brand the org monitors side by side: open threats stacked by severity, a 14-day new-findings trend line per brand, a "Share of voice" chart (each brand's slice of the org's mentions feed, last 30 days), and a table (open, needs a decision, new this week, average open score, taken down in 30 days, open takedowns, mentions in 30 days). |
| **Public reports** (`/reports`) | Scam reports from the public form, by status, with the threats they match; the form link per brand. |
| **Notifications** (`/notifications`) | Every in-app alert; the bell shows the latest. |
| **Brands** (`/brands`) | Per brand: details and delete, discovery keywords with the paired switch, official accounts and apps, visual reference, public report form. Tabs in `?tab=`; add a brand with `?add=1`. |
| **Settings** (`/settings/...`) | One page per section: **Alerts**, **Webhook**, **My notifications** (per-member brand/kind filter on top of the org's alert rules, plus an owner/admin-only "Organization defaults and locked kinds" section), and for takedown reporting **Setup** (a checklist of what's left before reports go out on their own, the organization and per-brand switches, Stop all sending), **Sending rules** (test mode or live, which threats qualify, hold before sending, limits, follow-ups, channels), **Sender mailbox**, **Authorization**, **Report templates**, **Report recipients**, **Cloudflare** and **History**. Old `/settings?section=` links redirect. |
| **Team** (`/team`) | Invite people, change roles, remove members, pending invites, and (owner/admin) a bell icon per member to edit their notification preferences directly at `/team/[userId]/notifications`. |
| **Account and security** (`/account`) | Profile, password, two-factor sign-in, Google sign-in, email, signed-in devices. |
| **Public report form** (`/report/<token>`) | No login. |

Every page has a skeleton loading state, and a thin progress bar shows navigation in flight. The
selected brand is remembered per browser.

### 9. Accounts, roles and tenancy

- **Sign-in** is our own (no auth provider since 2026-11): email + password, invite-only. Owners
  and admins invite people by email on the **Team** page, choosing their role (only owners
  invite owners); the invite link lasts 7 days, and the new person sets a password on accepting.
  "Forgot password" emails a 1-hour reset link. Only platform admins create organizations (see
  below). A new organization asks through **Request access** (`/request-access`, linked from the
  landing and sign-in pages; `routes/accessRequests.ts`): name, work email, organization, brands and
  an optional message. Each request is saved in `access_requests` and emailed to every platform
  admin over our SMTP (a failed email still leaves it saved), and is handled under **Access requests**
  in `/admin` (mark handled / dismiss / reopen, audit-logged). Same spam protection as the scam-report
  form, with 3 requests/hour per IP. The very first account is created from the CLI (`npm run auth:create-user`, see Local
  setup).
- **Platform admin panel** (`/admin`, "Admin panel" in the avatar menu; `routes/admin.ts`): for
  `users.platform_role = 'admin'`, set only with `npm run auth:make-admin -- --email <email>`
  (`--revoke` to remove), never through the API. The panel also requires 2FA on the account. It
  lists every organization (members, brands, findings, this month's scans, alert emails and Tavily
  searches, last member activity; Tavily is counted per brand in `brand_usage` since 2026-11-24, older
  searches show as "not attributed") and every user (orgs, sign-in methods, 2FA, last activity), shows the month's
  Tavily usage, creates organizations (without joining them) and invites their first owner. Every
  admin action goes to `admin_audit_log`, shown on the Audit log tab. A `superadmin` role that can
  make admins from the panel is planned.
- **Pausing monitoring** (admin panel, per organization or per brand; `lib/monitoredBrands.ts`): a
  paused brand gets no discovery, rechecks, CT/NRD/phishing-feed matching, app-store or social/web
  searches. Every job picks brands through `listMonitoredBrands()` / `MONITORED_BRAND`, and a job
  queued just before a pause checks again when it runs. Manual triggers (run discovery, social
  search, manual submit) return 409 `monitoring_paused`; public scam reports are still saved but
  not scanned. Data is kept, and the org's members see a banner.
- **Admin actions on users** (Users tab, "Actions…"): sign out everywhere, send a 7-day
  set-password link, reset 2FA (only after confirming outside the app that they lost phone and
  codes), delete user. On an org's page: remove a member. None can target the admin's own account;
  nothing may leave an org without an owner; another platform admin can't be deleted (revoke the
  role with the script first). A deleted user's notes and takedown records stay, unattributed.
- **Delete organization** (bottom of an org's page, type its exact name): one transaction removes
  every brand, finding, scan, report, setting, invite and alert record, and members who belong to
  no other org (except platform admins); then its screenshot files (`admin/deleteOrg.ts`). The
  audit row keeps the name and counts.
- **Read-only view into any org** ("View read-only" on an org's admin page): the normal app
  (overview, threats, finding pages, mentions, reports, settings) for that org, as a viewer, with
  a dark "Viewing … as platform admin" bar and Exit. Held on the session
  (`sessions.admin_view_org_id`); `authenticate()` refuses **every** write while it's set
  (`admin_read_only`), whatever the route, and re-checks the admin role + 2FA on each request.
  Exiting, switching to an own org or losing the role ends it; start and end are audit-logged.
  The admin's own account page and the admin panel keep working during a view.
- **Account and security** (`/account`, from the avatar menu): name; password change (needs the
  current one, signs out every other device, emails a notice); email change (needs the current
  password, confirmed through a 1-hour link sent to the new address, notice to the old one); and
  the list of signed-in devices with "sign out" per device or everywhere else.
- **Two-factor sign-in** (optional, per user, on the account page): an authenticator app
  (TOTP, RFC 6238: 6 digits, 30 s, ±1 step) plus 10 single-use recovery codes, shown once and
  stored only as hashes. With it on, the password step returns a 5-minute challenge instead of a
  session; 5 tries per challenge; a used code's time step is recorded so it can't be replayed.
  The TOTP secret is stored AES-256-GCM-encrypted with `AUTH_ENCRYPTION_KEY`. Turning it on signs
  out other devices; turning it off needs the password and a code (or a recovery code). A user who
  lost both phone and codes is reset with `npm run auth:disable-2fa -- --email <email>`.
- **Sign in with Google** (optional, shown only when `GOOGLE_CLIENT_ID`/`SECRET` are set;
  `routes/google.ts`): OpenID Connect code flow with PKCE, a nonce, and a single-use state tied to
  the browser by a short-lived `bm_oauth` cookie (blocks login CSRF). Still invite-only: Google
  signs in an existing account (matched by Google's user id, or on first use by its verified email,
  which then links it), or accepts an invite when the Google email is the invited one; an unknown
  Google account is refused. 2FA, if on, still asks for the code. Users can link or unlink Google
  on the account page; unlinking needs a password to fall back on.
- **How it works** (`apps/api/src/auth/`): passwords hashed with scrypt; the session is a random
  token in an HttpOnly, SameSite=Lax cookie (`bm_session`, 30 days, 7 days idle), stored only as a
  SHA-256 hash in `sessions`, which also holds the active organization. Reset and invite links are
  single-use hashed tokens in `auth_tokens`. These tables and `user_auth` (credentials) have no RLS
  and the app role has no grants on them; only the auth code reads them, via `adminPrisma`. Every
  state-changing request that carries the cookie must come from `WEB_APP_URL` (Origin check in
  `server.ts`), since SameSite treats sibling subdomains as same-site. Login is limited to 10
  tries per email and 30 per IP per 15 minutes; a reset or password change signs out everywhere.
- **Roles** (`owner`, `admin`, `analyst`, `viewer`) live in the `memberships` table. Owners
  change roles and remove members on the **Team** page, never their own, and the last owner
  can't be demoted or removed. Only owners and admins can change settings; others see them
  read-only.
- **Tenancy**: Postgres row-level security. Every request and pipeline query runs through
  `withTenant(orgId, fn)` (`lib/tenant.ts`) as the restricted `brandmonitor_app` role.
  `adminPrisma` is used only for auth (before any org context exists) and cross-tenant job
  dispatch.
- **Rate limits** (`lib/rateLimit.ts`): per IP 300 requests/min and 60 screenshots/min; per org 12
  manual discovery runs, 50 manual submissions and 3 social searches a day. In memory, so they
  reset on restart.
- **CORS** is locked to `WEB_APP_URL` (plus localhost in development).

All data queried is public (DNS, RDAP/WHOIS, public web pages, search results). If a run surfaces
a genuinely live phishing site, report it responsibly to the brand's security team.

---

## Local setup

### Prerequisites

- Node.js 20+ and npm
- Docker Desktop (runs Postgres on port 5450 and the Playwright scanner)

### Steps

```bash
# 1. Install. PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD keeps Chromium off your machine:
#    the scanner runs Playwright inside Docker.
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install

# 2. Start Postgres and the scanner (the first run downloads a few GB of images)
docker compose up -d --build

# 3. Configure (see the comments in each example file)
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.local.example apps/web/.env.local

# 4. Create the schema, the restricted brandmonitor_app role and its RLS policies
npm run prisma:migrate

# 5. Once per environment: create pg-boss's schema and grant brandmonitor_app access to it.
#    Re-run only after a pg-boss upgrade that changes its schema.
npm run queue:bootstrap -w @brand-monitor/api

# 6. Optional demo brand (org id seed-org-jambojet)
npm run prisma:seed

# 7. Your first account. Prints a one-time link to set the password (add --send-email to email it).
npm run auth:create-user -w @brand-monitor/api -- --email you@example.com --org seed-org-jambojet
#    or, without the seed:  ... -- --email you@example.com --new-org "My Org"
```

### Run

```bash
npm run dev:api   # http://localhost:4000, also starts the job queue and workers
npm run dev:web   # http://localhost:3000
```

Open the link from step 7, set a password, sign in, then open `/dashboard`. With no brand yet, a
short form creates one. Click **Run discovery** for an immediate pass, or wait for the background
jobs. Open the web app and the API on the same host name (both `localhost`), or the sign-in
cookie isn't seen.

> **Warning:** `npm run dev:api` runs the real recheck dispatcher, which sends real alert emails
> and scans real third-party sites. Don't leave it running. Stopping the terminal task may leave
> the node process alive: find it with `netstat -ano | grep :4000` and kill it. To work on the
> UI or sign-in without any of that, start the API with `DISABLE_SCHEDULERS=1` (no queue workers
> or dispatchers; discovery runs from the dashboard won't work).

### Configuration

API (`apps/api/.env`, full comments in `.env.example`):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Owner connection, used for migrations and admin access |
| `DATABASE_APP_URL` | Restricted `brandmonitor_app` connection, used at runtime (RLS applies) |
| `SCANNER_URL` | The Playwright scanner service (`http://127.0.0.1:3100` locally) |
| `PORT` | API port (4000) |
| `WEB_APP_URL` | The web app's origin: CORS, the Origin check on writes, links in emails |
| `COOKIE_DOMAIN` | Session cookie domain, e.g. `.gabrielochieng.com` so the web app on a sibling subdomain sees it; empty locally |
| `DISABLE_SCHEDULERS` | `1` = no queue workers or cron dispatchers (local UI work) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Sign in with Google (optional; both empty = no Google button) |
| `API_PUBLIC_URL` | The API's public origin, for Google's redirect URI (`<this>/auth/google/callback`) |
| `AUTH_ENCRYPTION_KEY` | 32 random bytes, base64; encrypts 2FA secrets and takedown sender credentials. Empty = 2FA can't be turned on. Never change it once set |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email alerts, invites and password resets |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `AI_EXPLANATION_DAILY_LIMIT` | AI explanations and mention labelling |
| `TAVILY_API_KEY`, `TAVILY_MONTHLY_CAP` | Social and web search |
| `ISC_CONTACT` | Contact shown to SANS ISC in the User-Agent (optional) |
| `CT_LOG_OPERATORS` | CT log operators to read, comma-separated as in Google's log list (default `Let's Encrypt`; `all` = every names-tile log) |
| `TURNSTILE_SECRET_KEY` | Spam protection on the public report form |
| `RECHECK_CONCURRENCY` | Parallel rechecks (default 3) |
| `AUTO_TAKEDOWN_ENABLED` | `1` = automatic takedown reporting may run for orgs that have it fully set up; anything else = global off |
| `TAKEDOWN_SMTP_ALLOW_PRIVATE` | Local testing only: lets an org's SMTP sender point at a private address (e.g. Mailpit). Never in production |

Web (`apps/web/.env.local`): `NEXT_PUBLIC_API_URL` and optionally
`NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the scam-report and access-request forms) and `NEXT_PUBLIC_CONTACT_EMAIL`
(the landing page footer's "Contact" link; unset = hidden).

A missing optional key turns its feature off rather than crashing: no Tavily key means no
social/web search, no AI key means the explain button shows an error.

### Tests

```bash
npx tsc --noEmit -p apps/api
npx tsc --noEmit -p apps/web
npx vitest run       # the integration test needs ALLOW_DB_TESTS=1 and a local Postgres
```

GitHub Actions runs the typecheck, build and tests (against a real Postgres service) on every
push and pull request to `main`.

### Deployment

`main` auto-deploys: the web app to Vercel, and the API and scanner (one container) to a Dokploy
VPS with a shared Postgres 18 server. See `DEPLOYMENT.md`.

---

## Known limits

- **No database backups yet** (top open issue).
- **CT covers Let's Encrypt's logs only by default** (~70% of new names; Google and Sectigo logs
  aren't read), and the new-domain feeds are partial, so new lookalike domains can still be missed.
  `.co.ke` has no public zone file, and a site with no certificate never shows up in CT.
- **Parked-page detection flaps** on some live sites. Alerts are debounced; the score still swings.
- **Scans come from a European data-centre IP with a desktop browser, homepage only.** Scam kits
  that only show the scam to Kenyan mobile visitors, or hide it deeper in a booking flow, can look
  clean. See ROADMAP Phase 4.
- **No comment-section monitoring** on the brand's own posts yet (ROADMAP Phase 2).
- **Screenshots** sit on a Dokploy volume without backups, and each scan overwrites the previous
  one.
- **On the office network**, a Fortinet web filter answers DNS for known-bad domains with a block
  page (208.91.112.55, HTTP 403), so local scans of real threats don't match production.
- No error tracking; rate limits are in memory only.

---

## Project layout

```
apps/
  api/       Fastify + Prisma + TypeScript
    src/routes/    REST API (brands, findings, alert rules, members, public reports, webhooks, ...)
    src/pipeline/  discovery, recheck, scoring, cadence, source monitors, takedown watch
    src/lib/       RDAP/WHOIS, DNS, indicators, favicon/visual matching, takedown kit, search clients
    src/queue/     pg-boss setup, schedules, alert dispatch, /health/jobs
    prisma/        schema and migrations (RLS policies live in the migration SQL)
  web/       Next.js 15: overview, threat feed, finding page, settings, public report form
  scanner/   Playwright in Docker: page load, screenshot, forms, parked pages, script links
packages/
  shared/    Zod schemas, types and severity thresholds shared by api and web
```

Table and field names in `apps/api/prisma/schema.prisma` follow `ARCHITECTURE.md` §7.
