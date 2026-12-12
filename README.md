# Trip Planner

A React + Vite single-page app (PWA) for planning overlapping trips across a Timeline, Map and Calendar. Data and sign-in go through Firebase (config from `VITE_FIREBASE_*` build variables, falling back to `firebase-applet-config.json`); the map uses OpenStreetMap: Leaflet with OSM tiles, [Photon](https://photon.komoot.io) for place search, the public [OSRM](https://project-osrm.org) server for driving routes and [BRouter](https://brouter.de)'s `rail` profile for train routes along real tracks. None of these need an API key.

## Local development

```bash
bun install
cp .env.example .env   # optional: only Firebase overrides
bun run dev            # http://localhost:3000
```

## Docker

The production image is multi-stage: Bun builds the static bundle, then nginx serves `dist/` with an SPA fallback, cache headers suited to the service worker, and a `/healthz` endpoint used by the Docker `HEALTHCHECK`.

```bash
docker build -t trip-planner .
docker run -p 8080:80 trip-planner
# or
docker compose up --build
```

There is no backend or database container: the app is static and talks to Firebase and the OpenStreetMap services from the browser. The public OSM tile, Photon, OSRM and BRouter servers are free but rate-limited and meant for light use, which suits a personal planner; for heavy traffic, point `src/lib/osm.ts` at your own or a paid provider.

## Deploying on Coolify

1. **New Resource → Public/Private Repository** (or GitHub App), pick this repo and branch.
2. **Build Pack:** `Dockerfile` (Dockerfile location `/Dockerfile`, base directory `/`).
3. **Ports Exposes:** `80`. Set your domain under **Domains** (e.g. `https://trips.example.com`); Coolify's proxy handles HTTPS.
4. **Environment Variables:**
   | Name | Required | Notes |
   | --- | --- | --- |
   | `VITE_FIREBASE_PROJECT_ID` | yes* | Setting it switches the app to the `VITE_FIREBASE_*` values below; left empty, `firebase-applet-config.json` is used. |
   | `VITE_FIREBASE_API_KEY` | yes* | |
   | `VITE_FIREBASE_APP_ID` | yes* | |
   | `VITE_FIREBASE_MESSAGING_SENDER_ID` | yes* | |
   | `VITE_FIREBASE_STORAGE_BUCKET` | yes* | |
   | `VITE_FIREBASE_AUTH_DOMAIN` | no | Defaults to `<project-id>.firebaseapp.com`. |
   | `VITE_FIREBASE_MEASUREMENT_ID` | no | Analytics only. |
   | `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | no | Empty uses the `(default)` Firestore database. |

   \* Only needed to point a deploy at a different Firebase project than the one committed in `firebase-applet-config.json` (currently `trip-planner-d2cef`, so these can stay unset). Copy the values from Firebase Console → Project settings → Your apps → Web app → SDK config. Tick **Build Variable** on every `VITE_*` variable; all of them are baked in at build time, so redeploy after changing any.
5. **Healthcheck:** the image defines its own `HEALTHCHECK`. If you enable Coolify's healthcheck instead, use path `/healthz`, port `80`.
6. **Volumes / persistent storage:** none needed.
7. Deploy.

### Setting up a new Firebase project

1. Create the project and add a **Web app**. Put its SDK config in `firebase-applet-config.json`, or set the `VITE_FIREBASE_*` build variables instead.
2. **Firestore Database:** create a database (the `(default)` one is fine), then deploy the rules: `firebase deploy --only firestore:rules --project <project-id>` (uses `firestore.rules` from this repo).
3. **Authentication → Sign-in method:** enable **Google**.
4. If you use Google Calendar sync, enable the **Google Calendar API** in the project's Google Cloud console.

Data does not move with the config: trips stored in the old project stay there.

After the first deploy, outside Coolify:

- **Firebase Console → Authentication → Settings → Authorized domains:** add your Coolify domain, or Google sign-in will fail.
- **Google Cloud Console → Credentials:** allow your domain in the HTTP referrer restrictions of the Maps API key (and of the Firebase web API key, if it is restricted). If you use Google Calendar sync, add the domain to the OAuth client's authorized JavaScript origins.
