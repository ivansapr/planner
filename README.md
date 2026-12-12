# Wayline: Overlapping Trip Planner

A React + Vite single-page app (PWA) for planning overlapping trips across a Timeline, Map and Calendar. Data and sign-in go through Firebase (config in `firebase-applet-config.json`); maps use the Google Maps JS API.

## Local development

```bash
bun install
cp .env.example .env   # fill in VITE_GOOGLE_MAPS_API_KEY
bun run dev            # http://localhost:3000
```

## Docker

The production image is multi-stage: Bun builds the static bundle, then nginx serves `dist/` with an SPA fallback, cache headers suited to the service worker, and a `/healthz` endpoint used by the Docker `HEALTHCHECK`.

```bash
docker build --build-arg VITE_GOOGLE_MAPS_API_KEY=your-key -t wayline .
docker run -p 8080:80 wayline
# or
VITE_GOOGLE_MAPS_API_KEY=your-key docker compose up --build
```

There is no backend or database container: the app is static and talks to Firebase and Google APIs from the browser.

## Deploying on Coolify

1. **New Resource → Public/Private Repository** (or GitHub App), pick this repo and branch.
2. **Build Pack:** `Dockerfile` (Dockerfile location `/Dockerfile`, base directory `/`).
3. **Ports Exposes:** `80`. Set your domain under **Domains** (e.g. `https://trips.example.com`); Coolify's proxy handles HTTPS.
4. **Environment Variables:**
   | Name | Required | Notes |
   | --- | --- | --- |
   | `VITE_GOOGLE_MAPS_API_KEY` | yes | Tick **Build Variable**. It is baked in at build time, so redeploy after changing it. |
5. **Healthcheck:** the image defines its own `HEALTHCHECK`. If you enable Coolify's healthcheck instead, use path `/healthz`, port `80`.
6. **Volumes / persistent storage:** none needed.
7. Deploy.

After the first deploy, outside Coolify:

- **Firebase Console → Authentication → Settings → Authorized domains:** add your Coolify domain, or Google sign-in will fail.
- **Google Cloud Console → Credentials:** allow your domain in the HTTP referrer restrictions of the Maps API key (and of the Firebase web API key, if it is restricted). If you use Google Calendar sync, add the domain to the OAuth client's authorized JavaScript origins.
