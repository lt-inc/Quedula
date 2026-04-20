# Rename naebalus domain: legendary-trio.me → quedula.me

## Goal
Migrate naebalus (Quedula) SaaS from `www.legendary-trio.me` to `www.quedula.me`. Old domain is fully removed (no redirect — will be repurposed later). Email stays on `legendary-trio.me` (SMTP from/privacy/legal/Message-ID untouched).

## Mode
Refactor (infra + code string replacement)

## Subtasks
- [ ] [backend-dev] Replace `https://www.legendary-trio.me` → `https://www.quedula.me` in `naebalus/be/app/config.py` (fields `tiktok_redirect_uri`, `frontend_url`) and `naebalus/be/docker/.env.example` (vars `TIKTOK_REDIRECT_URI`, `FRONTEND_URL`). Do NOT touch `smtp_from_email` / SMTP vars. Do NOT touch `services/email.py` Message-ID domain.
- [ ] [frontend-dev] Replace domain in `naebalus/fe/playwright.config.ts` (`baseURL`). Do NOT touch mailto links in `privacy/page.tsx` and `terms/page.tsx` (email stays legendary-trio.me). Update docs: `naebalus/CLAUDE.md`, `naebalus/PLAN.md`, `naebalus/tasks/auth-v2.md` — replace `www.legendary-trio.me` → `www.quedula.me` only where it refers to the app URL (not email domain, not registry.legendary-trio.me).
- [ ] [devops] `k3s/admin/naebalus.yml` ConfigMap `naeb-be-config`: update `TIKTOK_REDIRECT_URI` and `FRONTEND_URL` to quedula.me. Do NOT touch SMTP_FROM_EMAIL.
- [ ] [devops] `k3s/ingress/ingress.yml` `naebalus-ingress`: change `host` (both TLS and rules) from `www.legendary-trio.me` to `www.quedula.me`, and `secretName: legendary-trio-tls` → `secretName: quedula-tls`.
- [ ] [tester-unit] Grep-verify no stale `www.legendary-trio.me` references remain in naebalus repo (except email-related lines and registry URLs).

## Parallel Groups
Group 1 (run together): backend-dev, frontend-dev, devops
Group 2 (after group 1): tester-unit verification

## Out of scope (user does manually)
- DNS A-records for `www.quedula.me` and `quedula.me` → 194.34.238.253
- TikTok Developer Portal — update Redirect URI
- TLS cert creation on server. After user places cert files, command to load cert into cluster:
  ```bash
  kubectl create secret tls quedula-tls \
    --cert=/path/to/fullchain.pem \
    --key=/path/to/privkey.pem \
    -n admin
  # or replace if already exists:
  kubectl create secret tls quedula-tls \
    --cert=/path/to/fullchain.pem \
    --key=/path/to/privkey.pem \
    -n admin --dry-run=client -o yaml | kubectl apply -f -
  ```
  Then apply ingress: `kubectl apply -f ~/lt-inc/k3s/ingress/ingress.yml`
  And ConfigMap + restart: `kubectl apply -f ~/lt-inc/k3s/admin/naebalus.yml && kubectl rollout restart deployment/naeb-be -n admin && kubectl rollout restart deployment/naeb-fe -n admin`

## Notes
- Registry stays `registry.legendary-trio.me` — do not touch.
- SMTP / email addresses stay on `legendary-trio.me`.
- Old ingress host will simply disappear — no 301 redirect (domain to be repurposed).
