# Affiliate Portal Gap Analysis Velplay Partners vs. Our Affiliate Portal

**Date:** 31 Oct 2026
**Compared:**
- **Velplay:** `https://affiliate.velplay365.com`, logged in as a test affiliate (Bronze tier, Hybrid deal: CPA ₹50 + 25% RevShare).
- **Ours:** the partner portal in `affiliate/` (Next.js), the API in `api/core/affiliate_*.py`, and the admin screens in `admin/src/app/affiliates/`.

**How the data was collected**

- Every Velplay route (17, public and logged-in) was loaded in headless Chrome. Each page's full text, controls and API traffic were recorded.
- Every tab, modal, dropdown and filter was opened.
- The production JS bundle was read for:
  - the full route list (including pages not in the sidebar),
  - all 27 affiliate API endpoints,
  - the text of screens that can only be reached by submitting a form (apply steps 2–3, onboarding, 2FA login, KYC states).
- **Read-only.** No form was submitted, no link generated, no API key created, no click simulated.

**Effort legend** used below:

| Tag | Meaning |
|---|---|
| **FE** | Frontend only. Our API already returns the data. |
| **BE+FE** | Needs a new endpoint or field, plus UI. |
| **BIZ** | Needs a product or commercial decision before any build. |

---

## 1. Summary: what Velplay has that we don't

| # | Gap | Where | Effort | Priority |
|---|---|---|---|---|
| 1 | **Player Bets & Activity page**: round-by-round wager history of every referred player (game, bet, payout, house margin, outcome) | New page | BE+FE | High |
| 2 | **Deeper referral table**: withdrawals, turnover, wins/losses, earned vs pending commission per player; CPA-qualification progress tracker; lifecycle tabs; source filter; CSV export | My Referrals | BE+FE | High |
| 3 | **Deal terms transparency**: "Deal Details" modal listing every commercial term; tier/deal badges; balances strip | Dashboard | FE (fields already in `/affiliate/me`) | High |
| 4 | **Live "current cycle" earnings**: unsettled commission accrued since the last settlement, updating in real time | Dashboard, Referrals | BE+FE | High |
| 6 | **Reports depth**: daily-timeline grouping, NGR column, CPA-vs-commission split, click-to-lead %, Today/Yesterday/This Month presets | Reports | BE+FE | Medium |
| 8 | **Settings**: KYC status tab (with rejection reason), language, display currency, more timezones, email/SMS channel toggles, website/channel field | Settings | FE / BE+FE | Medium |
| 9 | **Auto-refresh**: dashboard re-polls continuously, notifications sync every 30 s; header notification popover; user menu | App shell | FE | Medium |
| 10 | Quick-amount buttons (25/50/75/100%), payout-method detail view, CSV export for payouts and links, "test & open link" | Payouts, Links | FE / BE+FE | Low |
| 11 | Override earnings calculator, "How it works" guide, recruitment link shown inline | Sub-Affiliates | FE | Low |
| 12 | **Performance tier ladder** (Bronze → Diamond, auto-upgrade by monthly FTDs) | Programme | BIZ + BE+FE | Decide |
| 13 | **Per-affiliate settlement cycle** (e.g. hourly) and **Net-Deposit commission basis** | Commission engine | BIZ + BE | Decide |
| 14 | Public extras: application-status page, sponsor-code input on apply form, tier ladder and webhook sandbox on landing page, login with affiliate code, installable PWA | Public pages | FE (status endpoint exists) | Low |
| 15 | **Admin settlement-cycle approval queue** (from the admin screenshots you shared), plus admin UI for ledger approve/clawback | Admin | BE+FE / FE | Medium |

Sections 2–4 give the detail behind each row. Section 5 lists where we are already ahead, so nothing gets lost in a rebuild. Section 6 lists things on Velplay we should **not** copy.

---

## 2. Page-by-page comparison

### 2.1 Dashboard

**Velplay has**

- **Period switch:** Today / Yesterday / Last 7 Days / This Month.
- **Partner identity card:** name, tier badge ("BRONZE PARTNER"), deal badge ("HYBRID DEAL"), affiliate code, email, deal summary ("Hybrid (CPA ₹50 + 25% RS)"), a **Deal Details** button and a "Manage Profile" link.
- **Deal Details modal.** It lists every commercial term in one place:
  - Active deal model and status ("Active & Approved")
  - CPA base payout (₹50 / lead)
  - Minimum cumulative deposit (₹1,000)
  - Allowed deposit window (up to N deposits to reach the minimum)
  - Qualification period (N days from registration)
  - A plain-language "Campaign Terms & Working Conditions" paragraph explaining CPA qualification
  - Partner tier, RevShare rate, calculation basis (Net Deposit)
  - Settlement cycle (Every 1 Hour), withdrawal hold (0 days)
  - Sub-partner override (3%), minimum payout threshold (₹200)
- **KPI cards:** Total Clicks, New Signups, Qualified Leads, Total Commission (CPA + RevShare), each labelled with the period.
- **Balance strip:** Available Balance, Pending Balance, Deal Model, Tier Level (with %).
- **"Active Settlement Cycle Activity" panel** (real-time). It shows the basis label, the cycle frequency, and two tabs:
  - *Deposits & Payouts:* cycle player deposits (count and amount), cycle player withdrawals (count and amount), net deposit volume, **live estimated RevShare (pending settlement)**, amount already settled, active players.
  - *Casino Gameplay:* current-cycle turnover, rounds played, player winnings, net player losses (GGR), pending amount.
- **Revenue & Activity Trends chart** with a metric switch: Commission / Qualified Leads / Clicks.
- **Conversion funnel:** Clicks → Registered Signups → Qualified CPA Leads, plus a Click-to-Lead rate.
- **Top Performing Campaigns:** campaign, clicks, qualified leads, revenue.
- **"Recent Player Game Rounds" live feed:** game and round ID, player, bet, win/loss result, **estimated RevShare earned on that round**, timestamp.
- **Continuous polling:** the dashboard endpoint is re-requested every few seconds while the page is open.

**We have:** a welcome banner, an "Accruals Active" pill and a commission-type pill. There are 6 stat cards with period-over-period trend % (clicks, signups, FTDs, active players, commission, pending payout). Below them sit a commission trend chart, a funnel (clicks → signups → FTDs), the top-5 links table with copy, and a recent activity feed.

**Missing on our side**

1. **Deal Details modal and deal/tier badges.** FE only: `serialize_affiliate` already returns `commission_type`, `commission_rate`, `cpa_amount`, `override_rate`, `payout_threshold`, `min_deposit`, `min_redeposits`, `qualification_period_days` and `tier_label`. Today we show only a one-line "Rev Share: X%" or "CPA: ₹X" pill.
2. **Balances strip** (available / pending / deal / tier) on the dashboard. We show only "Pending Payout".
3. **Live current-cycle panel.** BE+FE. We have no notion of "accrued since the last commission run". Commission only appears after the daily engine runs, so affiliates see nothing during the day. An endpoint that runs the same NGR maths as `affiliate_commission._player_ngr` over "last run → now" and returns an estimate would cover this.
4. **Chart metric switch.** Partly FE: `get_dashboard_chart` already supports `metric=clicks`; the frontend only ever requests `commission`. Adding `signups`/`ftds` metrics is a small BE change.
5. **Live game-rounds feed with per-round estimated commission.** BE+FE; see 2.5.
6. **Auto-refresh.** No `setInterval` or polling exists anywhere in our portal; every page fetches once on load.
7. **"Today" and "Yesterday" presets.** Our header offers 7/30/90 days plus a custom range. A custom range is more flexible, but there is no one-click "Today".

---

### 2.2 Tracking Links

**Velplay has**

- **Export Links (CSV)** and **Refresh Links** buttons.
- A "Website Host Environment" card showing the target base URL. It includes a *Local:5173 / Live* toggle (see section 6: a dev leftover).
- **Campaign table:** name, code and target path, clicks, signups, qualified leads. Row actions:
  - Copy URL
  - **Test & Open Link**
  - **Simulate Click (+1)** (see section 6)
  - View QR Code
- An always-visible **"Generate New Campaign Link" form**:
  - campaign name;
  - landing page: `/register` (recommended), `/`, `/sports`, `/casino`, `/vip`;
  - optional Sub-ID;
  - a live preview of the generated URL.
- A creatives panel ("High-Res PNG / GIF, auto-linked with your referral tag on download"). It was empty for this account.

**We have:** a link directory with search, clicks/signups/FTDs/conversion %/commission, copy, QR with PNG download, and archive. Links are created in a modal, with landing pages managed by admin and a mandatory Sub-ID. There is also a creative gallery (size filter, download, copy embed HTML) and a **Deep-Link Builder for Android/iOS apps**.

**Missing on our side**

1. **Export links to CSV.** BE+FE (or FE-only from the loaded list).
2. **"Test & Open Link"** button: opens the tracking URL in a new tab. FE, trivial.
3. *(Optional)* an inline create form instead of a modal. This is cosmetic.

Our links page is otherwise **ahead** (deep links, embed codes, archive, size filters).

---

### 2.3 Advanced Reports

**Velplay has**

- **KPI cards:** Total Tracked Clicks, Total Qualified Leads, **Total Net Gaming Revenue (NGR)**, Total Earned Commission.
- **Presets:** Today / Yesterday / Last 7 Days / Last 30 Days / This Month / All Time.
- **Group by:** Campaign Name / Sub-Affiliate or Sub-ID / **Date (Daily Timeline)** / Country or Geo.
- **Columns:**
  - Campaign
  - Clicks
  - Signups
  - Qualified Leads
  - **Click-to-Lead %**
  - **Total NGR Volume**
  - **CPA Bounties**
  - **Net Commission**
- Export CSV.

**We have:**

- From/To dates with presets 7/30/90 days and All time.
- Breakdown by link, sub-affiliate or country.
- Columns: Name, Clicks (Referrals for country), Signups, FTDs, Revenue (which is actually commission).
- Summary totals and a server-side CSV.

**Missing on our side**

1. **Daily timeline breakdown** (one row per day). BE+FE.
2. **NGR volume column and NGR total.** BE: aggregate `game_rounds` for the referred users, as the engine already does.
3. **Split of CPA bounties vs. revenue-share** in the commission column. BE: group ledger by `entry_type`.
4. **Conversion % column.** FE.
5. **Today / Yesterday / This Month presets.** FE.
6. Rename the "Revenue" header to "Commission", since that is what it shows.

---

### 2.4 My Referrals

**Velplay has**

- **"Settlement Watermark Engine" banner:** "Last settlement completed on <date/time>. Fresh calculations compute from that cutoff point."
- A **Current Cycle (Fresh) / All-Time History** toggle, which changes every figure on the page.
- **KPI cards:** Attributed Players (direct + sub-affiliate), Cycle Turnover (bets), Cycle P&L (win/loss), Cycle Commission (fresh unsettled earnings). In all-time mode these become Total Bets, All-Time Win/Loss, All-Time Earnings.
- **Lifecycle filter tabs:** All Players / CPA In Progress / CPA Qualified / Qualified Leads / Active Betters / Signups / Dormant.
- **Source filter:** All Sources / Direct Only / Sub-Affiliates.
- Search by player, ID or sub-affiliate.
- **Columns:**
  - Player account (name and ID)
  - Affiliate source (Direct Link or sub-affiliate name, plus the campaign)
  - **CPA qualification**: status badge (Qualified / In Progress / Expired) and a progress bar with %
  - Balance
  - Deposits
  - **Withdrawals**
  - **Total Bets**
  - **Winning**
  - **Loss**
  - **Earned**
  - **Pending**
  - **Lifecycle** (SIGNUP / FTD / …)
- **Expandable CPA Qualification Tracker** per player:
  - deposit progress (₹ deposited / ₹ target)
  - target required
  - pending deposit
  - redeposits pending
  - **days pending** (highlighted red when ≤ 3 days remain)
  - live balance
  - approved earnings
- **"Player Performance Profile"** view, with a sub-affiliate badge.
- Refresh and Export CSV. The CSV includes CPA status, target, pending deposit needed, redeposits pending, days pending, all money columns, lifecycle and first deposit date.

**We have:**

- Summary cards: Total Players, Active Players, FTD Rate, Total Commission.
- Status tabs: All / Active / Dormant / Blocked, with counts.
- Server-side search and pagination.
- Columns: Player, Signup, Balance, FTD Date, FTD Amount, Lifetime Deposits, Commission, Status.
- A **slide-in detail panel** with lifetime stats, a 6-month deposit chart and an activity timeline.

**Missing on our side**

1. **Per-player withdrawals, turnover, wins, losses, and earned vs pending commission.** BE+FE. Add the aggregates to `list_referrals` from transactions, `game_rounds` and the ledger.
2. **CPA qualification progress per player.** BE+FE. The rules already exist (`min_deposit`, `min_redeposits`, `qualification_period_days`, `player_meets_qualification`). Expose `cpa_status`, `cpa_progress_pct`, `pending_deposit`, `deposits_remaining` and `days_remaining` per referral, then render a progress bar and an expandable tracker.
3. **Lifecycle tabs** (CPA in progress / qualified / active bettors / signups only). Our tabs filter only on account status.
4. **Direct vs sub-affiliate source filter**, with a source column.
5. **Current-cycle vs all-time toggle** and a "last settled at" watermark. This depends on gap #4 / section 3.
6. **CSV export** of the referral list. BE+FE.

---

### 2.5 Player Bets & Activity (no equivalent in our portal)

Velplay has a whole page for this. Breadcrumb: *Dashboard / Referred Players / Match Bets & Activity*.

- **KPI cards:**
  - Total Turnover (with round count)
  - Player Wins (paid out)
  - Player Losses (house retention)
  - **Platform GGR** (turnover − wins)
  - **Estimated RevShare** at the partner's rate ("pending settlement")
- **Filters:**
  - referred-player dropdown
  - period: Since Settlement (Fresh), All Time, Today, Yesterday, Last 7 Days, This Month
  - outcome: All / Wins Only / Losses Only
  - free-text search (game, round, player)
- **Table:**
  - round ID / period
  - referred player (name, ID, Direct or sub-affiliate)
  - **game and provider**
  - **match details for sports bets** (e.g. "Presidents Trophy – Team A vs Team B (Cricket)")
  - bet amount
  - payout
  - **house margin**
  - outcome (HOUSE WON / PLAYER WON)
  - timestamp
- Clicking a player name filters the whole page to that player, with a "Clear Player Filter" link.
- Pagination (25 per page), Refresh Live, Export CSV.

**To build it:** add `GET /api/v1/affiliate/player-bets`. It should read `GameRound` for the affiliate's referred `user_id`s, the same source the commission engine already trusts, and return a summary block plus paginated rows. Then add a new portal page.

> **Privacy decision needed.** Velplay exposes every individual wager of every referred player to the affiliate. Our referral panel states *"Aggregated stats only"*. Decide whether round-level detail fits our policy, or whether to show only per-game aggregates.

---

### 2.6 Sub-Affiliates (Network)

**Velplay has**

- A "2-Tier Partner Program" header stating the override rate.
- **The recruitment link shown directly on the page** (`/apply?ref=<code>`), with Copy.
- **Stats:** Partners, Active Downlines, Network Players, Override earned.
- **Quick Override Calculator:** sliders for number of partners and average volume give an estimated monthly override.
- **"How It Works & Guide" modal:**
  - a 3-step passive income flow;
  - player links vs. partner links explained, with rates;
  - best channels to recruit (Telegram groups, media buyers, tipsters).
- Status filter (All / Active / Pending), search, Refresh, and an empty state with "Copy Invite Link".

**We have:**

- Summary cards: Sub-Affiliates, Network Signups, Total Overrides, Average Override Rate.
- A sub-affiliate table: joined date, recruits (regs/FTDs), sub-commission, override rate, override earned, status.
- An **invite modal that lets the affiliate pick the override tier**, with worked examples.

**Missing on our side** (all FE)

1. Override earnings calculator.
2. "How it works" guide modal.
3. Recruitment link visible on the page, not only inside the invite modal.
4. Active/pending status filter on the sub-affiliate list.

---

### 2.7 Earnings Ledger

**Velplay has:**

- Cards: lifetime commissions, available balance, pending approval, total entries.
- Tabs: All / Rev-Share / CPA Bounties / Overrides; search.
- Columns: TXN ID, posting date, commission model, attributed entity, calculated base, rate, credit amount, status.
- Export Statement (CSV).

**We have:** at least the same:

- type and status filters (including **Clawback**);
- search;
- columns: Tx Ref, Period, Type, Base, Rate, Amount, Status;
- a statements modal with period choice (this month, last month, YTD, all time).

**Missing on our side:** nothing material. *(Optional)* an "Available balance" card on this page.

---

### 2.8 Payout Requests

**Velplay has**

- Export Payouts CSV.
- **"Request New Withdrawal" panel inline** on the page: available balance, minimum payout, **fee ("0% Free")**, and an "Instant Gateway" label.
- **Payout destination cards** with a **Details modal** showing the full saved method (bank name, holder, account number, IFSC, branch, date added). A card can be selected right in the request form.
- **Quick-amount buttons: 25% / 50% / 75% / 100%** of the available balance.
- Add method: Bank Wire / UPI / USDT (TRC20), with a "set as primary" checkbox.
- Payout history: date, amount, method, reference/TXID, status.

**We have:**

- available balance, request-payout modal, manage-methods modal (Bank / UPI / Crypto, encrypted and masked), primary method;
- payout rules card;
- history with status filter and search.

**Missing on our side**

1. **25/50/75/100% quick-amount buttons.** FE.
2. **Payout-method detail view.** FE. We deliberately mask numbers, so show masked details plus the date added.
3. **Export payouts CSV.** BE+FE.
### 2.9 Settings

**Velplay has four tabs**

- **Profile Info:**
  - permanent affiliate code with **Copy**;
  - full name, email (locked), phone, company;
  - **Website / Channel (traffic source URL)**;
  - edit mode.
- **Preferences:**
  - **Display currency** (INR, USD, EUR, GBP)
  - **Timezone** (IST, UTC, GST, EST)
  - **Portal language** (English, Hindi, Spanish)
  - **Notification channels:** Email, **SMS**, Promotions & marketing updates
- **Security & 2FA:** Google Authenticator setup (QR, secret, code) and disable.
- **KYC Verification:** status (approved / rejected **with reviewer note** / pending) and the list of submitted documents.

**We have:**

- company, contact name, phone;
- timezone (Asia/Kolkata or UTC);
- currency locked to INR (by design);
- change password;
- 2FA enable/disable;
- per-event notification toggles (referrals, deposits, commission, payouts, key rotation).

**Missing on our side**

1. **KYC tab in Settings.** FE: `kyc_status` is already in `/affiliate/me`, and documents are serialized by `serialize_kyc_document`. Today KYC exists only inside onboarding, so an affiliate cannot see a rejection reason or re-upload afterwards.
2. **Website / traffic-source field.** Captured at application (`traffic_source`) but not editable or shown. BE+FE.
3. **Copy affiliate code** button. FE.
4. **Language preference.** BIZ + FE (requires i18n).
5. **Delivery channels** (email / SMS on/off), separate from event types. BE+FE.
6. More timezones. FE.

---

### 2.10 App shell, header and notifications

**Velplay has**

- Grouped sidebar: *General Workspace / Player Network / Payouts Desk*. The tier is shown under the user's name.
- **Notification popover from the bell:** unread count, mark all read, "view details", "Live alerts enabled · Auto-sync: 30s". Notification types include KYC, ticket replies and payouts.
- **User menu dropdown:** Logged in as and Account Settings.
- Light/dark theme toggle.
- **Installable PWA** (web manifest and service worker).

**We have:** a flat sidebar with an unread badge, the theme toggle, a bell linking to a full **Notifications page** (mark read/unread, mark all, clear all), and a static avatar.

**Missing on our side**

1. **Polling / auto-sync** of the unread count and live data. FE.
2. Bell **popover** (keep the full page as well). FE.
3. **User menu dropdown.** FE.
4. Sidebar section headings. FE, cosmetic.
5. PWA manifest and service worker. FE.

---

### 2.11 Public pages: landing, apply, status, login, onboarding

**Landing page.** Velplay has these and we don't:

- **Interactive tier ladder:** Bronze / Silver / Gold / Platinum / Diamond. Each tier shows its RevShare %, CPA, FTD requirement and perks.
- **"Interactive Income Gauge"** with a RevShare/CPA toggle. The FTD slider is mapped to tiers.
- **Developer webhook sandbox:** pick an event (FTD, bet wager, weekly payout) and "Transmit Test Event" to see a sample payload.
- **Live activity ticker** ("partner referred a user…", "payout processed…").
- **Telegram account-manager CTA** ("Message Manager").
- Footer links to Terms, Privacy and Cookie policy.

Our landing already has an earnings estimator, deal plans, providers, payments, FAQ and the platform showcase.

**Apply.** Both portals use a 3-step wizard (account → personal/traffic → payment).

- Velplay has a **visible "Sponsor / Partner Referral Code" field** on step 1. Ours accepts the sponsor only through the `?parent_affiliate_code=` URL parameter, so a sponsor code typed by hand can't be entered.
- Velplay also offers Skrill/Neteller as a payment preference.
- After applying, Velplay redirects to the status page.

**Application Status page (`/apply/status`).** Velplay has it; we don't. An applicant enters an email or affiliate code and sees:

- current status: Approved & Active / Pending Review / Suspended;
- affiliate code, commission tier, partner name, joined date.

Effort is FE only: our backend already has `GET /api/v1/affiliate/apply/status` (`application_status`).

**Login.** Velplay accepts **email or affiliate code**; ours accepts email or username. Both have 2FA. Ours also has "Forgot password" and "Keep me signed in".

**Onboarding.**

- Velplay shows an **approval gate** ("Approval Required only partners approved by an administrator can complete onboarding", with a *Check Status* button).
- For sub-affiliates it shows a **"Sub-Affiliate Partner Onboarding" card with sponsor code, commission and tier**.
- Our onboarding is more complete (terms → payout method → KYC upload → tracking link). The only extra worth taking is the **sponsor info card for sub-affiliates**.

---

## 3. Commission-model differences (engine level)

These are product decisions, not UI work, but they drive several of the gaps above.

| Aspect | Velplay | Ours |
|---|---|---|
| **Settlement frequency** | Set per affiliate. This account showed `every_1_hour` on the dashboard; another endpoint returned `weekly_monday`. Each cycle is stamped with `last_settled_at` (the "watermark"). | One global daily run (`run_affiliate_commissions`, or the admin "Run commissions now" button). Payout cycle is global: weekly, monthly or on-demand. |
| **RevShare basis** | Set per affiliate: **Net Deposit (deposits − withdrawals)** or gameplay GGR. A basis change can be scheduled (`next_revshare_calc_basis`). | NGR from `game_rounds` (stake − win, optional bonus deduction). Global, with no net-deposit option. |
| **Live estimate** | `cycle_estimated_revshare`, `unsettled_revshare`, and today/cycle turnover, GGR, deposits and withdrawals. | None. Commission is visible only after the run. |
| **CPA rules** | Minimum cumulative deposit, max deposits to reach it, qualifying days. **Progress shown per player.** | The same three rules exist per affiliate, with global defaults, but per-player progress is not shown to the affiliate. |
| **Withdrawal hold** | `payout_hold_days` per affiliate | Global "auto-approve after N days" (similar idea) |
| **Tiers** | Five performance tiers by monthly FTDs: 25% → 45% RevShare, CPA rising with tier. Shown to the affiliate as "Tier Level". | `tier_label` is chosen manually by admin (Bronze–Platinum). `commission_tier` actually stores network depth. No automatic progression. |
| **Negative carry-over** | Marketed as "No negative carryover". | Configurable (`negative_ngr_carry_forward`). |

**Recommendation:** we don't need hourly settlement to close most of the visible gap. A read-only "accrued since last run" estimate (gap #4) gives affiliates the same live feel without changing how money is written to the ledger. Treat Net-Deposit basis and a tier ladder as separate commercial decisions.

---

## 4. Admin side (from the two screenshots you shared)

Both screenshots come from **Velplay's** admin, not ours. They use `AFF-` affiliate codes (ours use `DLR-`), and labels such as "Settlement Approvals", "Cron Monitor" and "Export PDF" do not exist in our admin.

**Affiliate Cycle Settlement Approvals (Velplay).**

- KPI cards: Pending Approval (count and waiting payout), Settled & Credited (count and paid to balance), Rejected Cycles, Platform GGR.
- Actions: **Check Cycles Now**, **Full Approval (N pending)**, **Full Reject**.
- Tabs: Admin Need to Verify / Settled-Approved / Rejected / All Records.
- Filter by commercial basis; search by partner or cycle.
- Columns:
  - cycle ID and label ("Auto Settlement (Every 1 Hour)", settled by `system_auto`)
  - partner, code, email
  - cycle period (from → to)
  - basis (Net Deposit)
  - inflow, outflow, net base
  - commission, total payout
  - status, settled/created
- Row actions: **Verify & Approve**, **Reject**, Profile, Settlements.
- Header links: Cron Monitor, Affiliate Directory, Cashout Payouts, Settings.

**Our equivalent:**

- the Fraud & Audit Center's **Commission Runs** tab (started, period, triggered by, written, skipped, auto-approved, total);
- auto-approval after N days;
- backend endpoints `admin/affiliates/ledger/<id>/approve` and `admin/affiliates/ledger/<id>/clawback`, which **have no admin UI**.

**Gaps:**

1. A **review queue of pending commission** (per affiliate per period, with base and amount) with approve/reject and bulk actions. FE on top of the existing ledger endpoints, plus a list endpoint.
2. A **cron/engine monitor** (last run, next run, failures). Partly covered by the Commission Runs tab.

> Note on Velplay's design: hourly cycles create one row per affiliate per hour, even at ₹0. Their queue had 535 pending rows, almost all ₹0.00. If we build a queue, skip or auto-approve zero-value periods.

**Payout Approvals (Velplay):**

- cards: Awaiting Review, Pending Amount, Paid This Month;
- search and status filter;
- columns: affiliate and code, amount, payout details (method and account), requested date, status, view and reference;
- **Export PDF**.

Our Payout Approvals already covers approve, mark paid (with reference), reject (with reason) and bulk approve/pay/reject. Missing: **Export PDF/CSV** and a **"Paid this month" card**.

---

## 5. Where we are already ahead (keep these)

- Custom date-range picker in the header (any from/to), plus period-over-period **trend %** on every KPI.
- **Deep-link builder** for Android/iOS apps; creative gallery with size filter, **embed HTML** and download; QR with PNG download; **link archive**.
- **Referral detail side panel** with a 6-month deposit chart and activity timeline.
- Earnings: **Clawback** entry type and status; statement export by period.
- Notifications: a full page with read/unread per item, mark all, clear all; sidebar unread badge.
- Profile: **change password** (Velplay has none in Settings).
- Login: a "Forgot password" page and a backend reset flow. It is only half-built (see section 7), but Velplay's is worse: `/forgot-password` redirects to `/login?mode=forgot`, which renders the normal sign-in form.
- Onboarding: **KYC document upload** and payout-method setup before first login to the dashboard.
- API: **RSA keypair signing with nonce/timestamp**, key rotation with a grace period, revoke.
- Sub-affiliate invite lets the parent **choose the override rate**.
- Admin: **fraud flags** (IP limits, disposable email, self-referral), audit log, commission-run history, per-affiliate KYC review, global programme settings (cookie window, click retention, NGR bonus deduction, carry-forward, network depth).

---

## 6. Things on Velplay we should *not* copy

1. **Session token in the URL.** Every API call sends the JWT as `?token=…` in the query string. It ends up in server logs, browser history and proxies. We send it in the `Authorization` header; keep it that way.
2. **Player contact data sent to affiliates.** Their referrals API returns each referred player's **mobile number** and balance. The UI hides the number, but it is still in the response.
3. **"Simulate Click (+1)" button.** It lets an affiliate inflate their own click statistics.
4. **"Local:5173 / Live" host toggle.** A developer tool shipped to production partners.
5. **Inconsistent numbers.** Copy the features, not the figures:
   - the override is **5%** on the Network page but **3%** in Deal Details;
   - the dashboard says settlement is "Every 1 Hour", while the referrals API says `weekly_monday`;
   - Player Activity says "Pending daily settlement";
   - the landing page uses **$** while the portal pays in **₹**.
6. **Round-level wager data for every player** (section 2.5). Decide on privacy before building it.

---

## 7. Found in our own code during the comparison

- [reports/page.js:321](src/app/%28dashboard%29/reports/page.js#L321) shows a leftover **"Updated from mock system data"** label on the live Reports page.
- **Password reset doesn't work end to end.**
  - `request_password_reset` in `api/core/affiliate_services.py` only *logs* the reset token. No email is sent.
  - The portal has no reset-password page that calls `affiliate/auth/reset`.
  - An affiliate who forgets their password can't recover it without an operator.
- The Reports table header says **"Revenue"** but the column shows commission.
- The backend supports `metric=clicks` on `dashboard/chart`, but the frontend never uses it.
- Backend endpoints with **no UI**:
  - `apply/status` (portal);
  - ledger approve and clawback (admin).

---

## Appendix A: Velplay portal routes

| Route | Page |
|---|---|
| `/` | Landing page |
| `/apply` | 3-step application |
| `/apply/status` | Application status lookup |
| `/login` (`?mode=forgot`) | Sign in (+ 2FA step) |
| `/forgot-password` | Redirects to `/login?mode=forgot` |
| `/onboarding` | Approval gate + partner agreement |
| `/dashboard` | Dashboard |
| `/links` | Tracking links & creatives |
| `/reports` | Advanced reports |
| `/referrals` | My referrals |
| `/player-activity` | Player bets & activity |
| `/network` | Sub-affiliates |
| `/finance/earnings` | Earnings ledger |
| `/finance/payouts` | Payout requests |
| `/settings` | Settings (Profile / Preferences / Security & 2FA / KYC) |
