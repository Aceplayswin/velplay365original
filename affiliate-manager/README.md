# Affiliate Manager panel

For people who look after a set of affiliates. An admin creates their login and
assigns affiliates in the admin console (Affiliates → Affiliate Managers). A manager
can read only those affiliates, and cannot change anything about them.

## Run it

```bash
cp .env.example .env.local   # point NEXT_PUBLIC_API_URL at the API
npm install
npm run dev                  # http://localhost:3005
```

The API needs its tables first, once per database:

```bash
cd ../api
python manage.py ensure_affiliate_managers
```

Fresh databases get them from `api/database/init.sql`.

## Deploy

Run `deploy.ps1` from the repo root. For the first deploy, enter
`api admin affiliate-manager`, or `all`. The script:

- creates the API tables when it deploys `api`;
- copies `NEXT_PUBLIC_API_URL` from the affiliate portal's env file if this app has
  none yet, and stops before building anything if neither app has one;
- runs the app under pm2 as `velplay360-affiliate-manager` on port 3005.

Two things stay manual. Point a domain or proxy at port 3005, and set
`NEXT_PUBLIC_AFFILIATE_MANAGER_URL` in the admin app's env file, then rebuild it, so
the panel address appears with new login details.

`deploy.sh` has none of this: run the tables command and create this app's `.env` by hand.

## Where things live

| Path | What it is |
|------|------------|
| `src/app/login` | Sign-in with login ID and password |
| `src/app/(panel)/dashboard` | Totals across assigned affiliates |
| `src/app/(panel)/affiliates` | Assigned affiliates, and one affiliate's detail |
| `src/app/(panel)/profile` | Account details and password change |
| `api/core/affiliate_manager_*.py` | The API behind this panel |

## Performance

Clicking an affiliate on My affiliates opens their page, whose Performance tab shows
their clicks, registrations, first deposits, deposits, bonus, withdrawals and commission
over a date range, plus clicks and registrations per day. Bonus is money staff added to
the players' wallets from Users > Adjust in the admin console. Deductions never show,
and bonus does not change commission. Days are UTC, matching the
affiliate portal. Clicks older
than the programme's click retention setting (180 days by default) are purged, so
those days show 0. Staff see the same report on the affiliate's Performance tab in the
admin console.

## Share link

**Share link** on My affiliates gives the manager a signup link and a code. The link
fills the code into the application form, and typing the code there does the same.
The application is assigned to that manager, and appears in their list once staff
approve it. The API builds the link from its `AFFILIATE_URL` setting. A suspended
manager's code is treated as no code, so the application is left unassigned.

## What keeps a manager inside their assignment

The API enforces it. This app only displays what the API returns.

- Every panel read in `affiliate_manager_services.py` starts from `_assigned()`.
- An affiliate that is not assigned answers exactly like one that does not exist.
- Panel responses are allow-lists, so API keys, KYC files, payout account details,
  staff notes and the audit trail stay out.

The tests in `api/core/test_affiliate_managers.py` cover all of this:

```bash
cd ../api
python manage.py test core.test_affiliate_managers
```
