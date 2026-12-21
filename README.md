# MilkStop

MilkStop is a phone-friendly web app for finding nursing rooms nearby. It shows rooms on a map, uses GPS to sort them by distance, and lets parents see what's inside each room and rate it. It can be installed on a phone's home screen like an app.

- **Map:** the official Singapore OneMap. You can switch to OpenStreetMap in `config.js` for other countries.
- **GPS:** the "Near me" button sorts rooms by distance and gives walking directions through Google Maps.
- **Find by address:** type a street, building or 6-digit postal code to see the rooms nearest to it.
- **Photos and facilities:** parents add up to 3 photos and tick what they saw inside, so each room page fills up over time.
- **Ratings:** overall, cleanliness, privacy and comfort, plus a short review. Each visitor has one rating per room and can change it. No sign-up is needed: the app signs people in anonymously behind the scenes.
- **Adding rooms:** anyone can add a room, using their GPS or by moving a pin on the map, and anyone can report a correction.
- **Starter data:** 28 real Singapore venues from public parenting guides and official mall and airport pages (see `data/rooms-sg.json`, which links each venue to its source). The app also loads rooms that volunteers have mapped on OpenStreetMap (`baby_feeding=yes|room`).

## Setup (about 15 minutes, free)

### 1. Database (Supabase)
1. Create a free account at https://supabase.com and click **New project**. Choose the **Singapore** region.
2. Open **SQL Editor**, paste in the whole of `supabase/schema.sql` and click **Run**. This creates the tables and security rules and adds the 28 starter rooms.
3. Go to **Authentication → Sign In / Providers** and switch on **Allow anonymous sign-ins**.
4. Go to **Project Settings → API** and copy the **Project URL** and the **anon public** key.
5. Paste both into `config.js` (`supabaseUrl` and `supabaseAnonKey`). The anon key is meant to be public. Never use the `service_role` key.

Until step 5 is done, the app runs in **demo mode**: it works fully, but ratings are saved only on that phone.

### 2. Hosting (GitHub Pages)
1. Push this folder to a GitHub repository.
2. In the repository, open **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
3. After a minute the app is live at `https://<your-username>.github.io/milkstop/`. Share that link. On a phone, use **Add to Home Screen** to install it.

GPS needs `https`, which GitHub Pages provides automatically.

## Looking after the app
- **Reviews and rooms:** Supabase → **Table Editor**. You can delete spam there, edit room details, and set `verified` to true once a room is confirmed.
- **Corrections:** these arrive in the `reports` table. Fix the room, then tick `done`.
- **Wrong pin:** edit `lat`/`lng` in the `rooms` table. You can right-click the spot in Google Maps to copy its coordinates.

## Files
| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | The app |
| `config.js` | Your settings (database keys, map) |
| `data/rooms-sg.json` | Starter rooms used in demo mode |
| `supabase/schema.sql` | Database setup and starter rooms |
| `manifest.webmanifest`, `sw.js`, `icons/` | Home-screen install and offline support |

## Credits
Map tiles © OneMap / Singapore Land Authority. Room data from OpenStreetMap contributors (ODbL) where marked. The starter list draws on facts published by TheSmartLocal, SassyMama, Little Day Out, Fussy Mama, theAsianParent, SmartParents, MomsPumpHere, CapitaLand, Jewel and Changi Airport.
