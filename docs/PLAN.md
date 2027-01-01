# Build status

The product rules and screen designs live in the Zorion project on claude.ai ("Zorion build plan" and the mockup board). This file tracks what the code does today.

## Built

- **App** (`apps/app`): host sign-in with two-step, create a meetup with a fixed date or a date vote, people list, host-first voting, guest link with no account, guest codes, RSVP, fair middle, 5 to 8 closest places, shortlist and place vote, confirmation with directions, host edits (a new date keeps replies unless the host clears them), change log for the host, account, themes, light and dark, Pro checkout through Stripe, own categories for Pro, sponsored slots, hourly housekeeping that runs on normal traffic (no cron trigger). Phone, tablet and desktop layouts. Installable.
- **Site** (`apps/site`): landing page, admin portal (overview, categories and rules, sponsored and ads, users and plans, access and audit).
- **Shared**: rules engine (`packages/core`), database schema and migrations (`packages/db`), crypto (`packages/server`).

## Decisions taken

- Own sign-in in the Worker, with a customised second step.
- Places from OpenStreetMap or Google, switchable in the admin portal.
- Email through Resend.
- Two Workers: one for the app, one for the landing page and admin portal.

## Added after the first version

- Typing a starting place instead of sharing GPS.
- Routed trip times through Google's Routes API, switched on in the admin portal. The estimate is the default and the fallback.
- Privacy and terms pages (drafts for review).
- Browser tests for the main flows (`npm run e2e`).

- Emails beyond sign-in codes: news for hosts, and opt-in updates for guests.
- Free routed trip times through an OSRM server or openrouteservice.
- Zorion's own 3D map of Singapore (`packages/city`), the map for every meetup there. All 125,523 buildings and the streets are 1,140 small files in `apps/app/public/city/v1` (5.3 MB), built by hand with `scripts/citymap/build.py` from OpenStreetMap buildings and streets (ODbL) and the Singapore Land Authority's National Map Polygon for the coast, reservoirs, rivers and runways (Singapore Open Data Licence); the credit on the map and `NOTICE.txt` must stay. `flat.json` adds the whole country drawn simply and every street's name, for the flat map. Files are cached for a year, so new map data goes in a new folder (`v2`), not over the old one.
- The same map in every other country, 3D and flat, drawn from OpenFreeMap's open data as it's needed (`ground.ts` picks the source, `mvt.ts` reads it). Where the data has no height for a building, a likely one is used.
- Telegram as a second channel for the same updates as email, for hosts and guests.

## The redesign (approved 30 December 2026)

One full-screen city stands behind every screen, and the pages change in front of it.

- `stage.tsx` mounts the city once. A screen says what it wants with `useScene({ view, people, lit, map, picks })`; the camera flies there. `Deck` reports how much room it leaves, so the map keeps clear of the words.
- `city/map.ts` is that one engine: the ring's own view over Kampong Glam, or the crew's streets with routes and rough areas. `packages/city` draws the city itself (`scene.ts`), reads its files (`tile.ts`) and has the ring of light in `ring.ts` (one segment per person), Zorion, and the columns over picked places.
- It fetches only the tiles in the part of the screen nothing covers (about 7 on a phone), rests after 45 seconds untouched, stops when hidden, and turns down its own quality on a slow device.
- Without WebGL 2, or with "save data" on, the ring is drawn flat and `city/flat.ts` draws the crew's map with the ordinary 2D canvas: the same streets, buildings and markers, with street names. Outside Singapore the same two engines stand on other ground. With reduced motion the camera cuts and nothing loops.
- Codes send themselves on the last character, and light one segment per character. The guest's code stays on screen during the first visit, since it is shown only once.
- The landing page (approved 1 January 2027) is a meetup visitors can play over the same city: eight scenes, one camera that follows the scroll (`apps/site/src/landingcity.ts`), and daylight that turns to night from the ring once every vote is in. Friends can be dragged; routes and the fair middle are worked out in the browser along the real streets (`streets.ts`) and sent nowhere. It builds 25 of the app's own map files into the site, so the two never drift apart.
- Until that city has loaded, and on devices that can't draw it, each scene shows a picture of itself (`apps/site/src/stills`). After changing a scene's camera or the city's look, take them again with `scripts/landing-stills.mjs`.
- The parts are in `ui.tsx` (`Header`, `Deck`, `Title`, `Row`, `Pills`, `Plates`, `Codes`, `Actions`). Lists are rows under a line; there are no cards.
- Nothing changed in the server's rules or in what each person may see.

Not checked yet: a real phone, for speed and for the keyboard on an iPhone.

## Not built yet

- Routed transit times without Google. No free service offers them as a matrix.
- Pro prices and group sizes are placeholders: prices come from Stripe, group sizes from the admin portal (8 free, 30 Pro by default).
