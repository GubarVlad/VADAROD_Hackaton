# Final demo

Frontend baseline: GitHub main `3e1b4d9` (onboarding and phone telemetry).

## Start

Use Node 22 or newer and Python 3.10 or newer. From the repository root:

```sh
npm ci
npm run build
```

For the backend, copy `banking-backend/.env.example` to `.env` inside that directory and set your Inworld Base64 credential. Keep it server-side. Then:

```sh
cd banking-backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
set -a
. ./.env
set +a
.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 18602
```

In another terminal at the repository root:

```sh
VITE_API_PROXY_TARGET=http://127.0.0.1:18602 npm run preview -- --host 0.0.0.0 --port 5173
```

The Vite configuration permits the current demo ngrok hostname; add your hostname explicitly to `preview.allowedHosts` when using a different tunnel. Use `ngrok http 5173` for public HTTPS, required for browser microphone capture. Local HTTP supports text and file uploads but cannot access browser microphones.

## Devices

Open `/compat.html?demo=1` through `demo=4`. Profiles 9001–9004 have separate accounts and initial balances of 2100, 1800, 950 and 400 BYN. Existing balances are preserved on restart. Defaults apply only when profiles are first created. Security settings and payments are stored per account. This is demo profile selection, not production authentication.

Gemini handles text. Qwen VL reads PNG/JPEG requisites. Inworld STT transcribes audio. The optional second explanation pass is disabled by default; bank code checks permissions, limits, balance and confirmation independently of model output. SMS codes are simulated. No real transfers are made.

Android uses native camera capture. iPhone keeps the in-page preview and offers native capture as a fallback. Uploaded/transcribed data fills the chat input for review before submission.

## Payment and directory checks

The original hackathon fixture contains 10 entrepreneurs and 15 counterparty entries distributed across six clients. On startup, the four phone profiles each receive independent copies of those 15 entries in addition to their two synthetic recipients. Existing recipients and balances are preserved; repeated startup does not duplicate entries. Runtime additions are not shipped in Git.

Phone accounts include BYN, USD and RUB. Manual payments under Create preserve the selected account currency and reject automatic conversion. The payment chat prepares BYN drafts; for currency accounts it explains that manual currency payments are available. Generated demo IBANs have 28 characters. Startup repairs only known malformed synthetic fixture identifiers; arbitrary invalid recipient IBANs are rejected.

Try `Покажи моих контрагентов`, followed by `Переведи второму 50 рублей`. Recipient numbers refer to the displayed list in that session. The server rechecks recipient identity and requisites, permissions, limits and balance before creating a draft. `Измени сумму платежа на 150 рублей` updates the same draft, refreshes the displayed cards and invalidates previous review and SMS challenges.

Every draft requires checking `Я сверил реквизиты` before `Провести перевод`. Only that click requests a demo SMS; `/v1/sessions/{id}/drafts/{draft}/sms` expects `{"reviewed_recipient":true}`. Inserting or typing the code does not execute the payment: press `Подтвердить и подписать`. The server validates the entered code and returns the original receipt on repeated confirmation without a second debit.

SMS overlays render through a body portal with visual viewport sizing for mobile keyboards. Layout checks cover widths 320, 375, 390 and 412 pixels; real-device keyboard and camera verification remains necessary.

Run backend checks from `banking-backend` with `python -m pytest tests/test_agent.py tests/test_counterparty_directory.py tests/test_chat_amount_edit.py tests/test_demo_accounts.py` (install pytest separately for development).

Optional browser checks: install Playwright separately (`npm install --no-save playwright`), start the local demo on port 5173, and run `node scripts/test-sms-layout.cjs` with Google Chrome installed. All chat/session/SMS writes are intercepted with test responses; no real demo payments are executed. Screenshots are saved to the system temporary directory.

## Monitor access

Open `http://127.0.0.1:18602/monitor/` on the laptop. SSE events carry phone1–phone4 labels. Demo-animation buttons generate synthetic monitor events. The monitor is for the local demo and has no authentication; do not expose it as a production service.

Local HTTPS CA keys, certificate profiles, runtime databases, API credentials and local test recordings are not part of this commit. `public/setup-https.html` is a helper for a separately configured local CA, not a preinstalled certificate.
