# Marketplace listing app

Margin's Atlassian Marketplace listing, as a free app, is prepared under a
**second Forge app id**, separate from the one in `manifest.yml`. It is not
listed yet: the listing form has not been submitted.

Why two: once an app is submitted for listing, Atlassian no longer lets it be
shared by installation link ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)).
The app in `manifest.yml` keeps its development environment and its
installation link; the listing app is the same code, deployed only to its own
production environment.

| | App id in `manifest.yml` | Listing app (`app.json`) |
|---|---|---|
| Environments used | development (demo site), production (installation link) | production |
| Installed by | `forge install`, or the installation link | the Marketplace listing |
| Teamwork Graph query keys | `QUERY_KEYS` in `backend/core/graph.ts` | its own entry in `QUERY_KEYS` |
| Products | Jira, plus Confluence from source | Jira |

A Marketplace listing installs into one product. The listing app is a Jira
app, so the Confluence datasheet pages are not written there; the rest of the
equipment history works (see `docs/TEAMWORK-GRAPH.md`).

## Files

- `app.json`: the listing app's id and name.
- `logo.svg` → `logo-144.png` (144 × 144, the Marketplace app logo).
- `banner.svg` → `banner-1120x548.png` (the Marketplace banner).
- `screenshots/`: the three highlight screenshots at the Marketplace's standard
  size (920 × 450) with their 580 × 330 crops, taken from the listing app's
  production build on a Jira site of its own: the refused approval on the
  P-101 260 mm change, the panel's arithmetic, and the equipment history.

Render the PNGs again after editing an SVG:

```bash
rsvg-convert -w 144 -h 144 logo.svg -o logo-144.png
rsvg-convert -w 1120 -h 548 banner.svg -o banner-1120x548.png
```

## Set up the listing app (once)

1. Register it in the same Developer Space as the main app, from a scratch
   copy of the manifest (so `manifest.yml` keeps its id):
   ```bash
   mkdir /tmp/margin-listing && cp apps/forge/manifest.yml /tmp/margin-listing/
   cd /tmp/margin-listing && forge register "Margin for Jira"
   grep "id: ari" manifest.yml          # the new id
   ```
   Put the uuid in `app.json`.
2. Register the four Teamwork Graph queries for the new id and add its keys to
   `QUERY_KEYS` (see `docs/TEAMWORK-GRAPH.md`).
3. Deploy and install (below).

## Deploy and install

```bash
cd apps/forge
npm run deploy:listing                 # build, then forge deploy -e production as the listing app
forge install --app-id-override <listing app id> -e production \
  --site <your-site>.atlassian.net --product jira
```

`deploy:listing` swaps the id in `manifest.yml` only for the deploy and always
puts the file back. Pass Forge options after `--`, for example
`npm run deploy:listing -- --approve MAJOR_VERSION_RULE` when the scopes change.

Setup runs on install as it does for the main app: on a site where the main
app already manages project `MOC`, the listing app reuses that project and
adds its own approval check next to the main app's. Install it on a site of
its own unless you want both.
