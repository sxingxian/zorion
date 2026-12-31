# Security notes

What Zorion protects, how, and what is still open. Report a problem privately to the repository owner; do not open a public issue.

## What is sensitive

- Where people are. A guest's position is used to work out the fair middle and each person's travel time.
- Host accounts: email, password, authenticator key.
- The admin portal.

Card details never reach Zorion. Checkout and the customer portal are Stripe's own pages.

## Locations

- A person's coordinates are never sent to anyone else, including the host. Other screens get travel minutes only, and the drawn map places people on a ring by travel time.
- Maps are drawn in the app. No ad network ever receives a position. The places search receives only the middle point.
- Typing a place instead of sharing GPS: the typed words are looked up from Zorion's server, on a button press, so the map service sees neither the person's network address nor their name. Lookups are limited to 15 per network per ten minutes.
- Routed trip times are off by default. When an admin switches them on, starting points and candidate places are sent to the chosen routing service (Google, OneMap, openrouteservice, Geoapify or an OSRM server, tried in order when one is unavailable or out of free allowance) with no names attached. This is the one case where a position leaves Zorion, and the privacy page says so.
- Coordinates are erased when the meetup ends: 24 hours after its start, or 30 days after its last change if it never got a date. The meetup itself is deleted 90 days after that. The erasing runs hourly with normal traffic (there is no cron trigger), so in a quiet spell it happens with the next visit; an uptime monitor on `/api/health` keeps it to the hour.

## Host sign-in

- Built in the Worker with WebCrypto only. No third-party identity provider.
- Email plus a 6-digit code, or email plus password, or an authenticator first. With two-step on, the last step must be a different kind of proof from the first.
- Passwords: PBKDF2-SHA256, 100,000 rounds, per-user salt, keyed with a server-side pepper. 100,000 is the most Cloudflare Workers allow; the pepper means a stolen database alone cannot be cracked offline.
- Authenticator keys are stored encrypted (AES-GCM) with a 256-bit key from `TOTP_KEY`: its 32 bytes when it is base64 of 32 bytes, otherwise the SHA-256 of the string, which must be at least 32 characters. A used code cannot be used twice.
- Email codes, session tokens, recovery codes and guest codes are stored only as keyed hashes.
- Sessions are random tokens in `HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-` cookies.
- Five wrong codes or passwords pause sign-in for that account and network.
- Sign-in emails are limited to 5 per address and 20 per network in 15 minutes, so the form cannot be used to flood inboxes.
- Asking for a sign-in code answers the same way whether or not the email has an account.

## Guests

- No account. The link carries a random 128-bit token.
- A 4-character code identifies a guest on a new browser and is required to change any choice. Once the plan is confirmed, the server accepts only a change of reply; dates, food votes, place votes and starting points are refused.
- Three wrong tries pause code entry for that network for 10 minutes, and 20 wrong tries pause it for the whole meetup, so changing network does not help a guesser.
- The host can reset a guest's code. The host never sees it.

## Emails to guests

- Off unless a guest asks. The address is used only after the guest confirms it from their own inbox, so nobody can sign another person up for more than one confirmation email.
- Confirmation emails are limited to 3 a day per guest and 10 an hour per network.
- The address is never sent to the host or to other guests. It is erased when the guest stops the emails or when the meetup ends.
- Confirm and stop links carry a keyed code derived from the guest and the address. Nothing extra is stored, and the link dies when the address changes.
- Emails are sent after the response has gone out, so a slow or failing mail service never blocks a vote.

## Telegram

- Off unless a person connects it. Connecting uses a one-time link that opens Zorion's bot; pressing Start there proves the person controls that chat. The link's code is stored only as a hash, lasts 30 minutes, works once, and a new one replaces the old. Ten links an hour per person.
- The bot's webhook accepts a request only when it carries the secret given to Telegram, compared in constant time. Group chats are ignored, so updates only ever go to a private chat.
- The chat is never shown to the host or to other guests. A guest's chat is erased when the meetup ends; anyone can erase theirs with `/stop`, from the meetup page or under Account. If a person blocks the bot, the chat is erased.
- Messages carry the same content as the email: names, the meetup, the place and links. Never a sign-in code.

## Superior Niko

- Off unless a person links it from their Account: an 8-character code (kept as an HMAC, ten minutes, once) is swapped for a 256-bit token (kept as SHA-256). `/api/niko` takes only that token, is not a session, and answers four questions (`worker/niko.ts`), at most 120 times an hour. It can change nothing.
- It says no more than the person's own screens: only a meetup's host hears who replied what; a guest hears how many are going. Votes and trips (the person's own trip and starting label; for a host, each person's rough minutes to the middle, as the lobby shows) answer only links made with a code since migration 0014 (`everything`). Never a guest's starting point or their minutes to a known place, which would give it away, nor emails or meetup links. Suspending or deleting the account stops it.
- Superior Niko opens this app inside itself, as a browser would, so `https://app.midnightpoetry.studio` alone may show it in a frame (`frame-ancestors`); no other site can. It can't read the app: `/niko-frame.js` tells it only the path of the open page, does what its back, forward and reload buttons ask, and opens other sites' pages in a tab of their own.
- Superior Niko also shows the page `/niko-link`, so that the person links it without leaving Superior Niko. They must be signed in here and tap Allow; the page makes the same code and tells it to `https://app.midnightpoetry.studio` alone. Only that address may frame it (its own `frame-ancestors`), its policy allows less than the app's, and every other page stays unframeable. Signing in happens in a new tab, never in the frame.

## Requests

- Every state-changing request (webhooks and `/api/niko` aside, which take no cookie) must carry the `X-Zorion` header and come from the app's own origin, which browsers do not allow other sites to do.
- All input is validated with strict schemas. All SQL uses parameters. Own category names are reduced to letters, digits and spaces before they are used in a places search.
- Strict Content-Security-Policy on the app: scripts, styles, fonts and requests from the app's own origin only, no framing. The landing page additionally allows Google's ad hosts.
- API responses are never cached. The service worker never caches `/api`.

## Admin portal

- Password and authenticator, always both. No email sign-in, no recovery by email.
- Signed out after 30 idle minutes. Five wrong tries pause sign-in for 30 minutes.
- Support admins see masked emails and cannot change rules.
- Suspending or deleting a host, giving or removing Pro, and every ads change need a second admin to approve, once there are two admins.
- Pro given by an admin is stored apart from paid Pro (`users.pro_grant_until`, `users.plan`). Stripe only ever changes paid Pro, and giving Pro never touches a subscription. Given Pro ends by itself at the close of the chosen day in Singapore; the server checks the end date on every request.
- Every sign-in and change is written to an audit log.
- The first admin is created in the browser with a one-time setup token, only while no admin exists; more admins are created from the command line.

## Payments

- Stripe webhooks are verified by signature and timestamp, and each event is handled once.
- A plan changes only on a verified webhook, never on what the browser says.

## Keys entered in the admin portal

- Stripe, Telegram, Resend, Google, Geoapify and openrouteservice keys, and the OneMap account, are entered in the admin portal, not Cloudflare. Each is checked with one real request before it is saved. They are encrypted with AES-GCM under a key derived from `TOTP_KEY` before they are stored, and the portal only ever shows the last four characters of a key. Of the OneMap account it shows a masked email and nothing of the password; no hint of the password is stored either.
- The crew map: a person's exact start goes to others only if they turn on "Show me on the crew map" (off by default, can be turned off at any time). Otherwise others, the host included, get an unnamed rough area about 1 km wide whose centre is moved 250–450 m in a direction fixed per person (so reloading can't average it away), and their route line starts at the area's edge. The middle is hidden until three starts are in, because with two, the middle and your own start give away the other's. Route lines are cached per person and erased with locations when the meetup ends. Map requests are limited per network.
- When guests pick how they travel (a Pro setting), the host sees each person's way (walk, transit, cycle or car) but never another person's trip minutes: only their own trip to each place, the longest trip and the way of the person who has it. Several known places with one person's minutes would give away roughly where they start.
- Map tiles load in the browser straight from the chosen free service (OneMap, OpenFreeMap, VersaTiles, Maptoolkit); the CSP allows exactly those origins. MapLibre runs from its CSP build, with its worker served from our own origin, so no `blob:` workers are allowed. Those services see the viewer's network address and map area, nothing about the meetup.
- Zorion's own Singapore map (Admin > Maps > In Singapore > Zorion) is served with the app from `/city/v1`, so no map service sees the viewer's network address or area. It needs no change to the CSP. Its files hold only public map data (OpenStreetMap and data.gov.sg), never anything about a meetup; they are checked for their format and exact length before use. It can fall back to OneMap's tiles on a device that can't draw it.
- Map services are called from Zorion's server, never the person's browser, so they never see who asked. A starting-place lookup carries at most a point rounded to about 10 km, so it cannot reveal anyone's starting point. Free allowances are counted in the database (`usage_counters`) with one atomic update per call, so two requests at once cannot both slip past a limit. A service that refuses (401, 402, 403, 429) is skipped for an hour.
- Saving or removing a key, connecting the Stripe webhook, inviting an admin or switching one off needs a super admin and a fresh authenticator code (a used code can't be replayed), and is written to the audit log.
- Admins are invited by a one-time link that expires in 24 hours. The invitee sets their own password and authenticator.

## Ads

- Google ads never run inside the app. Each ad loads in a frame from `zorion.midnightpoetry.studio/ad-frame`, a different origin, so its scripts cannot read the app's pages, cookies or storage. The frame may only be embedded by the app (`frame-ancestors`), and the app accepts messages from that origin only, and only the words "filled" or "none".
- The app's content security policy allows only that one frame source. The landing page loads no third-party scripts at all.

## Releases

- Cloudflare pulls each update to `main` from GitHub and builds it; nothing on GitHub can deploy or reach the database. GitHub holds no Cloudflare or Neon key, and its Actions only read the code.
- The build holds `DATABASE_URL` as a build-only secret, so whoever can change `main` can change the live database. `main` should require a pull request and passing checks (DEPLOYMENT.md, How each update goes live).
- Migrations run after the tests pass, on `main` only, each in a transaction under a lock.

## Known limits and open items

- Rate limits are kept in the database. Add Cloudflare rate limiting rules in front for volume attacks (see DEPLOYMENT.md, Extra protection).
- A 4-character guest code is short by design. It is safe only together with the secret link and the limits above; do not reuse the pattern for anything more valuable than a meetup reply.
- Travel times are estimates from straight-line distance unless routed times are switched on. The fair middle itself is always worked out from distance.
- Browser tests cover the main flows against the local demo with made-up places. Real email, Stripe, OpenStreetMap and Google calls are only tested against fakes.
- No independent security review or penetration test has been done. Do one before handling real users at scale.
- The privacy and terms pages are drafts. They need a contact address and a legal review before launch (see DEPLOYMENT.md, After the first deploy).
