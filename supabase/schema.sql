-- MilkStop: database setup.
-- Paste this whole file into Supabase > SQL Editor and press Run.
-- It is safe to run again later: it only adds what is missing and refreshes the starter rooms.

create table if not exists public.rooms (
  id text primary key default gen_random_uuid()::text,
  venue text not null check (char_length(venue) between 1 and 80),
  kind text check (char_length(kind) <= 40),
  area text check (char_length(area) <= 60),
  address text check (char_length(address) <= 140),
  spot text check (char_length(spot) <= 200),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  size text check (size in ('S','M','L')),
  sqm int check (sqm between 1 and 500),
  seats int check (seats between 0 and 50),
  room_count int check (room_count between 1 and 100),
  hours text check (char_length(hours) <= 60),
  amenities text[] not null default '{}',
  notes text check (char_length(notes) <= 600),
  source_url text,
  verified boolean not null default false,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- room_id is plain text (no foreign key) so rooms that come from OpenStreetMap can be rated too
create table if not exists public.reviews (
  id bigint generated always as identity primary key,
  room_id text not null check (char_length(room_id) <= 80),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  stars int not null check (stars between 1 and 5),
  clean int check (clean between 1 and 5),
  privacy int check (privacy between 1 and 5),
  comfort int check (comfort between 1 and 5),
  body text check (char_length(body) <= 500),
  nickname text check (char_length(nickname) <= 30),
  created_at timestamptz not null default now(),
  unique (room_id, user_id)
);
-- what this parent saw inside the room (changing table, sink, ...)
alter table public.reviews add column if not exists amenities text[] not null default '{}';

create table if not exists public.photos (
  id bigint generated always as identity primary key,
  room_id text not null check (char_length(room_id) <= 80),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  path text not null unique check (char_length(path) <= 200),
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id bigint generated always as identity primary key,
  room_id text not null,
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  body text not null check (char_length(body) between 1 and 600),
  done boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.rooms enable row level security;
alter table public.reviews enable row level security;
alter table public.photos enable row level security;
alter table public.reports enable row level security;

-- Everyone can read rooms, reviews and photos
drop policy if exists "rooms are public" on public.rooms;
create policy "rooms are public" on public.rooms for select using (true);
drop policy if exists "reviews are public" on public.reviews;
create policy "reviews are public" on public.reviews for select using (true);
drop policy if exists "photos are public" on public.photos;
create policy "photos are public" on public.photos for select using (true);

-- Visitors (signed in automatically and anonymously) can add rooms; only you edit or delete them in the dashboard
drop policy if exists "visitors add rooms" on public.rooms;
create policy "visitors add rooms" on public.rooms for insert to authenticated with check (created_by = auth.uid() and verified = false);

-- Each visitor manages only their own rating and photos
drop policy if exists "add own review" on public.reviews;
create policy "add own review" on public.reviews for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "edit own review" on public.reviews;
create policy "edit own review" on public.reviews for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "delete own review" on public.reviews;
create policy "delete own review" on public.reviews for delete to authenticated using (user_id = auth.uid());
drop policy if exists "add own photo" on public.photos;
create policy "add own photo" on public.photos for insert to authenticated with check (user_id = auth.uid() and split_part(path, '/', 1) = auth.uid()::text);
drop policy if exists "delete own photo" on public.photos;
create policy "delete own photo" on public.photos for delete to authenticated using (user_id = auth.uid());

-- Correction reports: anyone can send one; only you read them in the dashboard
drop policy if exists "send report" on public.reports;
create policy "send report" on public.reports for insert to authenticated with check (user_id = auth.uid());

-- Photo storage: public to view, max 2 MB each, JPEG/WebP only; people upload into their own folder
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-photos', 'room-photos', true, 2097152, array['image/jpeg','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg','image/webp'];
drop policy if exists "upload own room photos" on storage.objects;
create policy "upload own room photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'room-photos' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "delete own room photos" on storage.objects;
create policy "delete own room photos" on storage.objects for delete to authenticated
  using (bucket_id = 'room-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Starter data: real rooms from public guides and official mall/airport pages (pins approximate).
-- Re-running refreshes these rows unless a visitor created them.
insert into public.rooms (id, venue, kind, area, address, spot, lat, lng, size, room_count, amenities, notes, source_url) values
($q$sg-takashimaya$q$, $q$Takashimaya (Ngee Ann City)$q$, $q$Department store$q$, $q$Orchard$q$, $q$391A Orchard Road, Singapore 238873$q$, $q$Level 4: a whole area set aside for nursing parents and young children$q$, 1.3025, 103.8345, $q$L$q$, null, array[$q$change$q$,$q$chair$q$,$q$private$q$,$q$lock$q$,$q$sink$q$,$q$hot$q$,$q$power$q$,$q$bin$q$,$q$all$q$]::text[], $q$Often called the largest nursing area on Orchard Road. Guides describe lockable nursing rooms, each with a cushioned changing station, an armchair and a power point, plus hot and cold water in a shared area that dads can use too.$q$, $q$https://www.littledayout.com/10-best-nursing-rooms-in-singapore-after-visting-100/$q$),
($q$sg-paragon$q$, $q$Paragon$q$, $q$Shopping mall$q$, $q$Orchard$q$, $q$290 Orchard Road, Singapore 238859$q$, $q$Levels 3 and 5, behind Lobby A near the toilets; also at the female toilet near Lobby C on Level 5$q$, 1.3039, 103.8358, null, 3, array[$q$lock$q$,$q$chair$q$]::text[], $q$Described as stylish lockable rooms with marble finishes and comfy seating.$q$, $q$https://thesmartlocal.com/read/nursing-rooms-orchard/$q$),
($q$sg-ion$q$, $q$ION Orchard$q$, $q$Shopping mall$q$, $q$Orchard$q$, $q$2 Orchard Turn, Singapore 238801$q$, $q$B4, B3, Level 3 and Level 4$q$, 1.304, 103.8319, null, 4, array[$q$change$q$,$q$private$q$,$q$lock$q$,$q$sink$q$,$q$hot$q$]::text[], $q$Guides mention hot and cold water, sinks, padded changing stations, a diaper and bed-liner dispenser, and private rooms with auto-locking doors. Older guides list B1 only, so check the mall directory.$q$, $q$https://thesmartlocal.com/read/nursing-rooms-orchard/$q$),
($q$sg-313$q$, $q$313@Somerset$q$, $q$Shopping mall$q$, $q$Orchard$q$, $q$313 Orchard Road, Singapore 238895$q$, $q$B3, Level 1 and Level 5 (near the Food Republic restrooms)$q$, 1.301, 103.8384, null, 3, array[]::text[], null, $q$https://thesmartlocal.com/read/nursing-rooms-orchard/$q$),
($q$sg-plaza-singapura$q$, $q$Plaza Singapura$q$, $q$Shopping mall$q$, $q$Dhoby Ghaut$q$, $q$68 Orchard Road, Singapore 238839$q$, $q$Levels 2 to 4 and Level 6$q$, 1.3007, 103.8452, null, null, array[]::text[], $q$Guides disagree: an older one lists only Level 3, next to #03-28.$q$, $q$https://thesmartlocal.com/read/nursing-rooms-orchard/$q$),
($q$sg-jewel$q$, $q$Jewel Changi Airport$q$, $q$Airport$q$, $q$Changi$q$, $q$78 Airport Boulevard, Singapore 819666$q$, $q$Baby care rooms on every level from B2 to L4, e.g. Level 1 near Lobby C; also a family lounge at Canopy Park on Level 5$q$, 1.3602, 103.9894, null, null, array[$q$change$q$,$q$hot$q$,$q$private$q$,$q$chair$q$,$q$lock$q$]::text[], $q$Guides describe private feeding cubicles with comfy seating, lockable doors and hot water dispensers. The Level 1 Lobby C room has two private breastfeeding rooms.$q$, $q$https://www.jewelchangiairport.com/en/faqs.html$q$),
($q$sg-changi-terminals$q$, $q$Changi Airport Terminals 1 to 4$q$, $q$Airport$q$, $q$Changi$q$, $q$Airport Boulevard, Singapore 819643$q$, $q$Baby care rooms throughout public and transit areas of all terminals$q$, 1.3554, 103.9897, null, null, array[]::text[], $q$Changi Airport keeps an official list of every baby care room by terminal.$q$, $q$https://www.changiairport.com/en/at-changi/facilities-and-services-directory/changi-airport-baby-care-rooms-nursing-and-changing-facilities.html$q$),
($q$sg-mbs$q$, $q$The Shoppes at Marina Bay Sands$q$, $q$Shopping mall$q$, $q$Marina Bay$q$, $q$2 Bayfront Avenue, Singapore 018972$q$, $q$Several rooms from B2 to Level 1; the main one on B2 near the restrooms$q$, 1.2838, 103.8591, null, null, array[$q$hot$q$,$q$chair$q$]::text[], $q$Guides list it among the better-equipped rooms, with hot water for making up feeds, a waiting area and comfortable seats.$q$, $q$https://www.fussymama.sg/nursing-rooms-singapore$q$),
($q$sg-suntec$q$, $q$Suntec City$q$, $q$Shopping mall$q$, $q$Marina Centre$q$, $q$3 Temasek Boulevard, Singapore 038983$q$, $q$Main room on Level 1 with two nursing alcoves; a smaller Level 2 room with one seat$q$, 1.295, 103.8583, $q$M$q$, 2, array[$q$private$q$,$q$chair$q$,$q$change$q$]::text[], $q$Guides mention comfy chairs in the alcoves, several padded changing tables and a bottle steriliser in the main room.$q$, $q$https://www.fussymama.sg/nursing-rooms-singapore$q$),
($q$sg-vivocity$q$, $q$VivoCity$q$, $q$Shopping mall$q$, $q$HarbourFront$q$, $q$1 HarbourFront Walk, Singapore 098585$q$, $q$Main baby room on Level 2 by the Play Court; another on Level 3 at Lobby H$q$, 1.2644, 103.8223, null, 2, array[$q$private$q$,$q$hot$q$,$q$sink$q$]::text[], $q$Guides mention nursing cubicles, hot and cold water and sinks. One guide said the Level 2 room was closed at the time, so check before you go.$q$, $q$https://www.fussymama.sg/nursing-rooms-singapore$q$),
($q$sg-raffles-city$q$, $q$Raffles City$q$, $q$Shopping mall$q$, $q$City Hall$q$, $q$252 North Bridge Road, Singapore 179103$q$, $q$Basement 1 and Level 3, near the restrooms$q$, 1.2937, 103.853, null, 2, array[]::text[], null, $q$https://www.fussymama.sg/nursing-rooms-singapore$q$),
($q$sg-tampines-mall$q$, $q$Tampines Mall$q$, $q$Shopping mall$q$, $q$Tampines$q$, $q$4 Tampines Central 5, Singapore 529510$q$, $q$Level 2, near Lift Lobby A$q$, 1.3526, 103.9447, null, 1, array[]::text[], null, $q$https://www.capitaland.com/sg/malls/tampinesmall/en/concierge.html$q$),
($q$sg-century-square$q$, $q$Century Square$q$, $q$Shopping mall$q$, $q$Tampines$q$, $q$2 Tampines Central 5, Singapore 529509$q$, $q$Levels 2 and 4$q$, 1.3524, 103.9437, null, 2, array[]::text[], null, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-tampines-1$q$, $q$Tampines 1$q$, $q$Shopping mall$q$, $q$Tampines$q$, $q$10 Tampines Central 1, Singapore 529536$q$, $q$Level 2$q$, 1.3543, 103.9452, null, 1, array[$q$change$q$,$q$sink$q$]::text[], $q$Padded diaper changing station and a sink.$q$, $q$https://sg.theasianparent.com/baby-friendly-malls-in-singapore$q$),
($q$sg-bedok-mall$q$, $q$Bedok Mall$q$, $q$Shopping mall$q$, $q$Bedok$q$, $q$311 New Upper Changi Road, Singapore 467360$q$, $q$Level B1, near Best Denki and the restrooms$q$, 1.3248, 103.9292, $q$L$q$, 1, array[]::text[], $q$Often named one of the largest nursing rooms, with space for up to 4 strollers.$q$, $q$https://www.sassymamasg.com/singapore-nursing-room-ultimate-guide/$q$),
($q$sg-changi-city-point$q$, $q$Changi City Point$q$, $q$Shopping mall$q$, $q$Changi Business Park$q$, $q$5 Changi Business Park Central 1, Singapore 486038$q$, $q$Several rooms between B1 and Level 2$q$, 1.3344, 103.9627, null, null, array[]::text[], $q$Guides disagree on the levels; one lists Levels 1 to 3.$q$, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-parkway-parade$q$, $q$Parkway Parade$q$, $q$Shopping mall$q$, $q$Marine Parade$q$, $q$80 Marine Parade Road, Singapore 449269$q$, $q$B1, Level 1, Level 2 and Level 3$q$, 1.3015, 103.9052, null, 4, array[]::text[], null, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-westgate$q$, $q$Westgate$q$, $q$Shopping mall$q$, $q$Jurong East$q$, $q$3 Gateway Drive, Singapore 608532$q$, $q$Basement 1 near Syoujin (#B1-13) and Level 4 near NK Robotics (#04-18)$q$, 1.3343, 103.7425, null, 2, array[]::text[], null, $q$https://www.capitaland.com/sg/malls/westgate/en/concierge.html$q$),
($q$sg-imm$q$, $q$IMM$q$, $q$Shopping mall$q$, $q$Jurong East$q$, $q$2 Jurong East Street 21, Singapore 609601$q$, $q$Level 2, near Lobby D$q$, 1.3349, 103.7468, null, 1, array[]::text[], null, $q$https://www.capitaland.com/sg/malls/imm/en/concierge.html$q$),
($q$sg-jem$q$, $q$JEM$q$, $q$Shopping mall$q$, $q$Jurong East$q$, $q$50 Jurong Gateway Road, Singapore 608549$q$, $q$Basement 1, Level 3 and Level 5$q$, 1.3333, 103.7433, null, 3, array[]::text[], $q$Guides disagree; an older one lists only B1 and Level 5.$q$, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-jurong-point$q$, $q$Jurong Point$q$, $q$Shopping mall$q$, $q$Boon Lay$q$, $q$1 Jurong West Central 2, Singapore 648886$q$, $q$Levels 2 and 3 (one guide also lists Basement 1)$q$, 1.3397, 103.7067, null, null, array[]::text[], null, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-causeway-point$q$, $q$Causeway Point$q$, $q$Shopping mall$q$, $q$Woodlands$q$, $q$1 Woodlands Square, Singapore 738099$q$, $q$B1, Levels 1 to 5 and Level 7; the largest is on B1$q$, 1.436, 103.786, null, null, array[]::text[], null, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-northpoint$q$, $q$Northpoint City$q$, $q$Shopping mall$q$, $q$Yishun$q$, $q$930 Yishun Avenue 2, Singapore 769098$q$, $q$About 10 rooms across the North and South Wings, from B2 to Level 4$q$, 1.4296, 103.8357, null, 10, array[]::text[], null, $q$https://thesmartlocal.com/read/nursing-rooms-singapore-malls/$q$),
($q$sg-nex$q$, $q$NEX$q$, $q$Shopping mall$q$, $q$Serangoon$q$, $q$23 Serangoon Central, Singapore 556083$q$, $q$Level 2, Lobby A (other levels have rooms too)$q$, 1.3508, 103.8722, $q$S$q$, null, array[$q$change$q$,$q$sink$q$,$q$hot$q$]::text[], $q$The Level 2 room is small, with a padded changing mat and hot and cold water. One reviewer found no power points or seating.$q$, $q$https://www.littledayout.com/nex-nursing-room/$q$),
($q$sg-waterway-point$q$, $q$Waterway Point$q$, $q$Shopping mall$q$, $q$Punggol$q$, $q$83 Punggol Central, Singapore 828761$q$, $q$Largest on Level 2 near the children's indoor playground; more rooms in the basements$q$, 1.4065, 103.9022, null, null, array[$q$change$q$,$q$sink$q$,$q$hot$q$,$q$private$q$,$q$power$q$]::text[], null, $q$https://www.smartparents.sg/baby/breastfeeding/your-go-guide-nursing-rooms-singapore$q$),
($q$sg-bukit-panjang-plaza$q$, $q$Bukit Panjang Plaza$q$, $q$Shopping mall$q$, $q$Bukit Panjang$q$, $q$1 Jelebu Road, Singapore 677743$q$, $q$Level 1 inside the ladies' restroom, Levels 2 and 3 next to the lifts, Level 4 next to the library$q$, 1.3799, 103.7643, null, 4, array[]::text[], null, $q$https://www.sassymamasg.com/singapore-nursing-rooms-ultimate-guide/$q$),
($q$sg-gardens-by-the-bay$q$, $q$Gardens by the Bay$q$, $q$Park or zoo$q$, $q$Marina Bay$q$, $q$18 Marina Gardens Drive, Singapore 018953$q$, $q$Bayfront Plaza visitor services and selected spots in Bay South Garden$q$, 1.2816, 103.8636, null, null, array[$q$change$q$]::text[], $q$Ask the visitor services counter at Bayfront Plaza for the nearest room.$q$, $q$https://www.momspumphere.com/places/place/details/3745_gardens-by-the-bay-nursing-rooms-singapore$q$),
($q$sg-zoo$q$, $q$Singapore Zoo$q$, $q$Park or zoo$q$, $q$Mandai$q$, $q$80 Mandai Lake Road, Singapore 729826$q$, $q$Main entrance, Rainforest KidzWorld and Reptile Garden$q$, 1.4043, 103.793, null, 3, array[$q$private$q$]::text[], $q$Nursing cubicles separated by curtains.$q$, $q$https://www.momspumphere.com/places/place/details/3747_singapore-zoo-breastfeeding-room$q$)
on conflict (id) do update set
  spot = excluded.spot, size = excluded.size, room_count = excluded.room_count,
  amenities = excluded.amenities, notes = excluded.notes, source_url = excluded.source_url
where public.rooms.created_by is null;
