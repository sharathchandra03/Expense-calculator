# Google Play launch checklist

## Done in code
- Installable PWA: manifest with id, scope, icons, shortcuts that now work; zoom enabled; `<main>` landmark; offline page; user-approved updates.
- Public `/privacy`, `/terms`, `/account-deletion` (no login needed) and an in-app deletion path. Both are required by Play.
- Production dependency audit: 0 vulnerabilities. CI runs audit, typecheck, tests, build.

## You must do
1. **Deploy** to a permanent HTTPS domain; set env vars from `.env.example` including `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_SUPPORT_EMAIL`. Run `supabase db push`.
2. **Legal review** of the three pages. Replace the support email.
3. **Wrapper decision**
   - Trusted Web Activity (Bubblewrap) is enough if you stay a web app.
   - Capacitor if you need native biometrics, scheduled notifications or widgets.
4. **TWA steps**: choose a permanent package ID; generate with Bubblewrap; enable Play App Signing; publish `/.well-known/assetlinks.json` with the Play signing SHA-256; build an AAB; test on internal track.
4a. **Native splash**: the white screen before the in-app animation is drawn by the TWA wrapper, not by the web app. In `twa-manifest.json` set `backgroundColor` to `#f3f1fb` (same as the web launch screen), use the PennyFlow icon as the splash image, keep `splashScreenFadeOutDuration` short, then run `bubblewrap update` and rebuild. Android 12+ always shows its own system splash; it can be coloured but not removed.
5. **Billing policy blocker**: Play requires Google Play Billing for digital subscriptions sold inside Play-distributed apps. Razorpay checkout must be hidden in the Play build and Plus sold through Play Billing (Digital Goods API) with server-side token verification. This is the largest remaining engineering item.
6. **Console forms**: Data safety (account info, financial info optional via backup, support diagnostics, photos for screenshots), Financial features declaration (tracking only, no loans), content rating, target audience, app access instructions, privacy and deletion URLs.
7. **Store assets**: 512 icon (exists), 1024x500 feature graphic, 2-8 phone screenshots, descriptions. Do not advertise bank sync until a live provider exists.
8. **Live bank import** needs FIU/provider onboarding; it is correctly hidden from paid benefits for now.
9. Test: two-account isolation, backup/restore on a clean profile, account deletion, offline relaunch, Android back button, OAuth return inside the TWA.
