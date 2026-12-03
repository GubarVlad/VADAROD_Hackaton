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

## Monitor

Open `http://127.0.0.1:18602/monitor/` on the laptop. SSE events carry phone1–phone4 labels. Demo-animation buttons generate synthetic monitor events. The monitor is for the local demo and has no authentication; do not expose it as a production service.

Local HTTPS CA keys, certificate profiles, runtime databases, API credentials and local test recordings are not part of this commit. `public/setup-https.html` is a helper for a separately configured local CA, not a preinstalled certificate.
