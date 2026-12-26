# Travel finder

Compares trains, flights and buses between two places in India, and favours tickets you can actually get.

```
cd travel
npm install
npm run demo          # try everything with invented prices, no keys needed
npm start             # http://127.0.0.1:4000, then press Keys to add yours
npm test
```

Needs Node 22 (22.13 or later).

## Put it online (works from a phone)

1. On [vercel.com/new](https://vercel.com/new), import this repository and set **Root Directory** to `travel`.
2. Add three environment variables, marked sensitive: `APP_PASSWORD` (12 characters or more), `RAILKIT_API_KEY` and `SERPAPI_KEY`.
3. Deploy, open the link, sign in, and use the browser's **Add to Home screen**.

Online, the app does nothing until `APP_PASSWORD` is set. Changing the password signs every device out. After changing
any variable, redeploy.

## What it does

| Feature | How |
|---|---|
| Confirmed ticket | Checks live seats per class. Shows confirmed, RAC, or waitlisted with the chance of confirming. "Confirmed only" is on by default. If fewer seats are left than travellers, it is not called confirmed. Tatkal is checked within a day of travel. |
| Steal deals | Flights below Google's usual price range for the route. Trains at least 20% under the median of four or more similar confirmed trips, transfers included. Never applied to estimates. |
| Nearby stations | Searches every useful station and airport around both ends, then compares the same class with estimated transfer cost added. |
| Compare apps | For a shortlisted flight, fetches each booking site's live price. For trains and buses, you note the final price from each app and the lowest is marked. |
| Book and pay | Links to IRCTC, ConfirmTkt, ixigo, MakeMyTrip, Cleartrip, Skyscanner, redBus and others. Payment happens there; this app never handles money or logins. |

## Where the data comes from

| Data | Source | Without a key |
|---|---|---|
| Train seats and fares | [RailKit](https://railkit.in) (`RAILKIT_API_KEY`), an unofficial third-party service | 2016 timetable, estimated fares |
| Flight prices | Google Flights through [SerpApi](https://serpapi.com) (`SERPAPI_KEY`) | Links only |
| Bus prices | None: no bus company offers an open price API | Estimate and links |

One search uses up to 22 RailKit calls (6 station searches, 16 seat checks) and 1 SerpApi call. Each flight site
comparison uses 1 more. Repeat searches are cached for a few minutes. Lower the RailKit limits in `.env` for a small quota.

RailKit's SDK is published obfuscated, so its version is pinned and it runs in a separate process with no access to
your files or environment (`src/providers/railkit.js`). Review any upgrade.

Keys are entered in masked boxes, checked, and saved to `.env` on this computer. They can only be set from the computer
running the app, and the page can never read them back.

## Limits

- Direct trains, buses and one-way trips only. Flights may have stops.
- Seats and prices can change between the check and payment.
- Booking sites do not document their search links, so a link can break. They are all in `src/links.js`.
- `npm start` listens on this computer only. Set `APP_PASSWORD` before sharing it on a network, or others can spend your API quota.
- Wrong-password limits are counted per server instance, so choose a long password.

## Bundled data

`data/` is built by `scripts/build-data.mjs` from:

- [datameet/railways](https://github.com/datameet/railways), CC0: stations and timetable
- [OurAirports](https://ourairports.com/data/), public domain: airports
- [GeoNames](https://www.geonames.org/), CC BY 4.0, via the `all-the-cities` package: cities
