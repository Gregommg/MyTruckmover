# MyTruckMovers

Request a truck, get matched with a nearby driver, track it live, and pay by M-Pesa STK Push or PesaPal checkout.

```
trackmovers/
├── server/    Node.js + Express + Socket.IO + SQLite (API, realtime, M-Pesa, email; serves the web app)
├── web/       Web app: home page, customer + driver apps (HTML, external style.css, app.js, icons.js, Leaflet maps)
├── mobile/    Mobile app (React Native / Expo, Android + iOS, icons from @expo/vector-icons)
├── assets/    Source logo/icon artwork (see "Logo and app icon" below)
├── Dockerfile, docker-compose.yml, Procfile   Deployment files (see "Deploying")
```

## 1. Run the server + web app

Requires Node.js 18+.

```bash
cd server
npm install
cp .env.example .env      # Windows: copy .env.example .env
npm start
```

At minimum, set `JWT_SECRET` and `ADMIN_KEY` in `.env` to your own random values. M-Pesa and email are optional — see below — the app runs fine without them.

Open http://localhost:4000. Register one **Customer** and one **Driver** (use two browsers or a private window).

Testing tips on a laptop (no GPS):
- Driver: choose *Online – truck is empty*, then press **Set my location on the map** and tap the map.
- Customer: tap the map to pin pickup/destination (or search a place), see the price, send the request.
- Put the driver within 10 km of the pickup to accept directly; put them farther away to test **Apply for job**.

## 2. Run the mobile app

```bash
cd mobile
npm install
# edit src/config.js  -> set SERVER_URL to http://<your-computer-LAN-IP>:4000
npx expo start
```

Scan the QR code with **Expo Go**. Phone and computer must be on the same Wi-Fi.
If Expo Go says the SDK version doesn't match: `npx expo install expo@latest && npx expo install --fix`.

Maps: Expo Go works out of the box. For a standalone Android build, add a Google Maps API key in `app.json`.

## Screens

- **Home page** (before login): what MyTruckMovers is, how it works, Log in / Get started.
- **Home** (after login): greeting, your current request or job with the time remaining, stats, shortcuts, and **Change password**. Drivers set Offline / Empty / Dropping off soon here.
- **Request** (customer) / **Jobs** (driver): the map. Customers pin pickup and destination, see the price and a driving-time preview, then follow the truck and pay before pickup. Drivers see open requests, their net trip amount, and navigate.
- **Trips / History**: past and current requests or jobs, each with its payment status.

## Navigation map

- The route is drawn on the map with the **time remaining**, distance and arrival time, updated live as the truck moves.
- **Driver:** navigates to the pickup first, then to the destination once *Item picked up* is pressed. A banner shows the next turn and its distance, and **Open in Google Maps** hands over to full voice navigation.
- **Customer:** sees the same route from the truck to the pickup point, then to the destination, with the time remaining. Before sending a request, the map shows the trip route and estimated drive time.
- Routes come from `GET /api/route`, which uses OSRM (free, no key). The public demo server is for testing; set `ROUTING_URL` to your own OSRM server or a compatible provider for production. If routing is unreachable the apps fall back to a straight-line estimate (marked "est.").

## Customer payments and driver settlements

Payment is collected after a driver accepts and must be completed before the driver can mark the item as picked up. Customers can use M-Pesa STK Push or the PesaPal checkout page (bank/card/mobile methods depend on the merchant account). Provider callbacks are verified server-to-server before a trip is marked paid.

Configure either or both payment providers in `server/.env`:
   ```
   APP_BASE_URL=https://your-render-domain.onrender.com
   MPESA_ENV=sandbox
   MPESA_SHORTCODE_TYPE=paybill
   MPESA_SHORTCODE=174379
   MPESA_PASSKEY=...
   MPESA_CONSUMER_KEY=...
   MPESA_CONSUMER_SECRET=...
   MPESA_CALLBACK_URL=https://your-render-domain.onrender.com/api/payments/callback/<MPESA_CALLBACK_SECRET>
   MPESA_CALLBACK_SECRET=<long-random-secret>
   PESAPAL_ENV=sandbox
   PESAPAL_CONSUMER_KEY=...
   PESAPAL_CONSUMER_SECRET=...
   CLOUDINARY_CLOUD_NAME=...
   CLOUDINARY_API_KEY=...
   CLOUDINARY_API_SECRET=...
   ```
`MPESA_CALLBACK_URL` and the PesaPal IPN must be public HTTPS endpoints. PesaPal registers `https://<APP_BASE_URL>/api/payments/pesapal/ipn` on first checkout unless `PESAPAL_IPN_ID` or `PESAPAL_IPN_URL` is configured. The PesaPal checkout only offers payment methods enabled for your merchant account.

Successful collections settle to the merchant account configured with the provider. The app does not custody funds or automatically transfer between accounts: it records a trip's commission and driver payable amount using the percentage configured at booking time. After delivery, an admin manually pays the driver by bank or M-Pesa and records the transfer reference on the Admin page. A paid but not-yet-delivered trip remains held in the admin settlement list.

The Admin dashboard is at `/admin.html`. Sign in with `ADMIN_KEY` from Render's environment settings. It covers overview metrics, driver review and private document links, trip/payment status, customer and driver accounts, commission and per-truck pricing, and driver payouts. Price and commission changes apply to new requests only. The admin session expires after eight hours; keep `ADMIN_KEY` private.

### Automatic driver payouts
Driver payouts use Safaricom Daraja B2C. Set `MPESA_B2C_INITIATOR_NAME`, `MPESA_B2C_SECURITY_CREDENTIAL`, `MPESA_B2C_SHORTCODE`, and a random `MPESA_B2C_CALLBACK_SECRET` (at least 32 characters) in Render. The B2C product must be enabled for the Daraja app, and the sender shortcode must be funded and approved for production disbursements. These are private settings; never put the security credential or consumer secret in source control.

After both customer payment is verified (M-Pesa or PesaPal) and the driver marks the trip delivered, the server sends the snapshotted driver share to the driver's registered phone using B2C. The commission remains with the platform's collection merchant account; the B2C shortcode must separately have funds available for the transfer. Callback URLs are generated from `APP_BASE_URL` and `MPESA_B2C_CALLBACK_SECRET`. An ambiguous provider timeout is marked for reconciliation rather than retried automatically, to avoid duplicate transfers. Pre-existing trips are not auto-paid on deployment; review them in the dashboard before manually initiating any payout.

## Forgot / change password

- **Change password** (logged in): Home page → *Change password*. Calls `POST /api/account/change-password` with the current and new password.
- **Forgot password** (logged out): *Forgot password?* on the login screen → enter your email → a 6-digit code is emailed → enter the code and a new password. Codes expire after 15 minutes and can only be used once.
- Resend is the default (`MAIL_PROVIDER=resend`). Verify your sender domain and set `RESEND_API_KEY` and `MAIL_FROM` in Render (or `server/.env`). `MAIL_FROM` must use an address on the verified domain, for example `MyTruckMovers <notifications@yourdomain.com>`. SMTP settings are ignored unless `MAIL_PROVIDER=smtp` is explicitly selected; a missing Resend key does not silently switch to SMTP.
- To explicitly use SMTP instead, set `MAIL_PROVIDER=smtp` in `server/.env` or Render:
  ```
  SMTP_HOST=smtp.yourprovider.com
  SMTP_PORT=587
  SMTP_USER=...
  SMTP_PASS=...
  MAIL_FROM=MyTruckMovers <no-reply@yourdomain.com>
  ```
  Any standard SMTP provider works (Gmail with an app password, SendGrid, Mailgun, Amazon SES, etc.).
- **Without a mail provider configured**, development logs the reset code to the server console for testing. Production logs delivery failures; it never exposes the code in the API response.

## Push notifications

- In the web app, log in and choose **Enable notifications**. Web Push requires HTTPS and a VAPID pair; generate one with `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in Render.
- In the mobile app, log in and choose **Enable notifications** on Home. Push requires a physical device, an EAS project ID (`npx eas init` from `mobile/`), and Android FCM/iOS APNs credentials configured in EAS before building. `EXPO_ACCESS_TOKEN` is optional.
- Push alerts cover new nearby driver requests, applications and assignments, payment results, trip cancellation, pickup, and delivery. A user must opt in separately on each browser/device.

## Logo and app icon

The truck-with-wordmark logo is generated by `assets/gen_logo.py` (Python + Pillow) — plain code drawing shapes and text, no external image service involved. Pre-rendered copies are already in place:
- `web/assets/` — favicons (`icon-32.png`, `icon-192.png`, `icon-180.png` for iOS) and `logo.png` used in the nav bars and auth screen.
- `mobile/assets/` — `icon.png` (app icon), `adaptive-icon.png` (Android adaptive-icon foreground, transparent), `splash.png` (launch screen), `favicon.png` (Expo web build).
- `assets/` at the project root — the full-size originals, in case you want to re-export at other sizes or edit the wordmark.

To change the wordmark or colors, edit `assets/gen_logo.py` and re-run it (`pip install pillow && python3 assets/gen_logo.py`), then copy the files it writes into `web/assets/` and `mobile/assets/` again (see the filenames at the top of `main()` in that script).

## How it works

| Requirement | Implementation |
|---|---|
| Register/login with phone, email, name, role | `POST /api/register`, `/api/login` (JWT, bcrypt) |
| Change / forgot password | `POST /api/account/change-password`, `/api/auth/forgot-password`, `/api/auth/reset-password` (email, or console-logged in dev) |
| Driver extra info | ID (PDF), passport photo (PDF), truck registration no., front truck photo (image). Stored privately, never served publicly |
| Truck size selection | 4 types in `server/pricing.js` (pickup, small, medium, large). Drivers only see requests for their truck type |
| Price before sending | `POST /api/quote`; the server recomputes it when the request is created (base + per-km, KES) |
| Destination pin | Tap the map (or search a place on web) |
| See trucks around | `GET /api/trucks/nearby`: online trucks that are *empty* or *dropping off soon*, no personal info |
| Nearby drivers notified | Realtime push to drivers within `NEARBY_KM` (default 10 km) |
| Far drivers | See requests on the map and **apply**; no notification; the customer must accept the application and can see the applicant's live location |
| Name + phone hidden until accepted | Server only includes them after acceptance |
| Live tracking | Driver GPS to Socket.IO to the customer map, with route and ETA. Status flow: accepted, picked up, completed |
| 10-minute retry | Server checks every 15 s; after `RETRY_MINUTES` it re-broadcasts with a wider radius, up to `MAX_RETRIES`, then marks the request expired |
| Driver can't cancel | `POST /requests/:id/cancel` returns 403 for drivers; only the customer can cancel |
| M-Pesa / PesaPal payments | STK Push or PesaPal checkout via `POST /requests/:id/pay`; callbacks/IPN are verified with provider APIs; `POST /requests/:id/pay/check` is the fallback |
| Admin pricing and commission | Protected `/admin.html`; settings persist in Neon/Postgres or SQLite and are snapshotted for each new trip |
| Driver settlement | Paid trip enters payable state only after delivery; admin records the manual payout reference |
| Driver uploads | Truck images and ID/passport PDFs are stored as private authenticated Cloudinary assets when configured |
| Installable web app | PWA manifest and service worker; use **Download app** on the landing page and install from a supported HTTPS browser |

## Configuration (`server/.env`)

Core: `PORT`, `JWT_SECRET`, `NEARBY_KM`, `RETRY_MINUTES`, `MAX_RETRIES`, `ADMIN_KEY`, `REQUIRE_APPROVAL`, `ROUTING_URL`.
Storage: `DATABASE_URL` (Neon/PostgreSQL; if blank, SQLite uses `DB_PATH`), `UPLOADS_DIR`, and Cloudinary credentials for private truck images and driver PDFs.
Payments: M-Pesa `MPESA_*` variables, PesaPal `PESAPAL_*` variables, and `APP_BASE_URL`.
Email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`.

### Approving drivers (optional)
Set `REQUIRE_APPROVAL=true`. New drivers can't go online until approved:

```bash
curl -H "x-admin-key: YOUR_ADMIN_KEY" http://localhost:4000/api/admin/drivers
curl -X POST -H "x-admin-key: YOUR_ADMIN_KEY" http://localhost:4000/api/admin/drivers/2/approve
# view a document:
curl -H "x-admin-key: YOUR_ADMIN_KEY" http://localhost:4000/api/admin/files/<filename> -o doc.pdf
```

## Deploying

The server is a single Node.js process that also serves the web app — one container, no separate frontend build. A `Dockerfile`, `docker-compose.yml`, `.dockerignore` and `Procfile` are included at the project root.

For production, set `DATABASE_URL` to your Neon connection string. Driver truck photos and ID/passport PDFs use authenticated Cloudinary storage when configured. PDF download links are issued only through the admin-protected API and expire after one minute. Local development may use `UPLOADS_DIR` when Cloudinary is not configured; production requires Cloudinary so driver files persist across redeploys.

A health check is available at `GET /api/health` for any platform that wants one.

### Docker (any host, or docker-compose)
```bash
docker compose up --build -d
```
Edit the `environment:` block in `docker-compose.yml` first (or use `env_file: .env`). This works identically on a plain VPS with Docker installed.

### Render / Railway / Fly.io
The included `render.yaml` configures a Render web service and prompts for private environment values. Connect the repository, set `DATABASE_URL` to Neon, configure `APP_BASE_URL` to the service's public HTTPS origin, then enter the Cloudinary and payment-provider credentials in Render's environment settings. The Render filesystem is ephemeral; use Neon for the database and Cloudinary for private truck photos and driver PDFs. `UPLOADS_DIR=/tmp/uploads` is temporary upload staging only.

The web app is installable as a PWA from a supported browser over HTTPS. The **Download app** button opens the browser's install prompt when available; it does not produce a native Android APK or iOS package.

### Heroku (or any buildpack-based platform)
The included `Procfile` (`web: node server/server.js`) is enough — push the repo, set the config vars, and add Node.js as the buildpack. Note: Heroku's filesystem is ephemeral, so set `DB_PATH`/`UPLOADS_DIR` to a mounted add-on volume, or migrate to a hosted Postgres if you outgrow SQLite.

### A plain VPS (no Docker)
```bash
cd server && npm ci --omit=dev
# use pm2, systemd, or similar to keep it running:
npx pm2 start server.js --name mytruckmovers
```
Put Nginx or Caddy in front for HTTPS (required for GPS in the browser and for the M-Pesa callback URL).

### Before going live
- Deploy behind **HTTPS** — required for GPS in the browser/app and for the M-Pesa callback URL to be reachable.
- Use long, random `JWT_SECRET`, `ADMIN_KEY` and `MPESA_CALLBACK_SECRET` values — never reuse the placeholders in `.env.example`.
- Switch `MPESA_ENV=production` and use your live shortcode/passkey once you're ready to take real payments.
- Mobile location updates work while the app is open. Background tracking needs `expo-task-manager` and a dev build.
- Web maps use free OpenStreetMap tiles and Nominatim search; for heavy traffic use a paid provider.
# MyTruckMovers
