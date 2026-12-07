# CardWorth

**See everything your library card gets you for free, and what it could replace.**

Live site: https://cardworth-zeta.vercel.app

A US public library card often comes with free ebooks, audiobooks, movies, newspapers, online courses, language lessons, tutoring and more. Every library lists these differently, so most people never find out. CardWorth reads library websites and puts it all in one place.

- Search any US public library by name, city or ZIP code, or use your location
- See the free services we found on that library's own website, with links to each one
- Tick the subscriptions you pay for now and see what you could cancel
- Find library cards you can get even if you live somewhere else
- Download everything as JSON

## How it works

1. **Libraries.** Every public library system and branch comes from the IMLS Public Libraries Survey.
2. **Websites.** Each library is matched to its website through OpenStreetMap, Wikidata and Overture Maps places, by name and location.
3. **Reading.** Once a month a polite bot (`CardWorthBot`) visits each site, follows links that look like eResources or digital library pages, reads up to 14 pages, honors `robots.txt` and waits between requests.
4. **Detection.** A library counts as offering a service when its pages link to that service's own domain, or clearly name it. The list of services lives in `catalog/perks.json`.
5. **Prices.** Typical prices for the paid services a library perk can stand in for live in `catalog/prices.json`, each with a source and date.

The whole refresh runs in GitHub Actions (`.github/workflows/refresh.yml`) on the 3rd of every month and commits the results to `data/`. Vercel rebuilds the site when that commit lands.

## Project layout

```
catalog/   services we detect, prices, and cards anyone can get
data/      generated library data (one JSON file per state) and manual fixes
scripts/   the data pipeline
src/       the Astro site
```

## Run it yourself

Needs Node 22.

```bash
npm install
npm run dev
```

To rebuild the data from scratch:

```bash
npm run data:fetch
npm run data:match
npm run data:crawl
npm run data:build
```

`data:crawl` takes hours for the whole country. Set `CRAWL_MINUTES` to stop early; it picks up where it left off next time.

## Fixing the data

Found a mistake? [Open an issue](https://github.com/zaydmulani09/cardworth/issues/new) with the library and a link that shows it. Fixes go in `data/overrides.json`:

```json
{
  "websites": { "IL0001": "https://example.org/" },
  "perks": { "IL0001": { "add": [{ "id": "kanopy", "page": "https://example.org/eresources" }], "remove": ["hoopla"] } }
}
```

## API

Static JSON, no key needed:

- `/api/meta.json`
- `/api/perks.json`
- `/api/prices.json`
- `/api/cards.json`
- `/api/libraries/{state}.json`

## Credits

- Library list: IMLS Public Libraries Survey (public domain)
- Website addresses: © OpenStreetMap contributors (ODbL), Wikidata (CC0) and Overture Maps Foundation places data (CDLA Permissive 2.0)
- ZIP code locations: US Census Bureau Gazetteer files

Code is MIT licensed.
