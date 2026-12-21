// Rebuilds supabase/schema.sql from the template below plus data/rooms-sg.json.
// Run with: node tools/build-schema.js
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const rooms = JSON.parse(fs.readFileSync(path.join(root, "data/rooms-sg.json"), "utf8"));

const q = v => v == null || v === "" ? "null" : typeof v === "number" ? String(v) : "$q$" + String(v) + "$q$";
const arr = a => "array[" + a.map(q).join(",") + "]::text[]";

const sql = `-- MilkStop: database setup.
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
${rooms.map(r => `(${q(r.id)}, ${q(r.venue)}, ${q(r.kind)}, ${q(r.area)}, ${q(r.address)}, ${q(r.spot)}, ${r.lat}, ${r.lng}, ${q(r.size)}, ${q(r.room_count)}, ${arr(r.amenities)}, ${q(r.notes)}, ${q(r.source_url)})`).join(",\n")}
on conflict (id) do update set
  spot = excluded.spot, size = excluded.size, room_count = excluded.room_count,
  amenities = excluded.amenities, notes = excluded.notes, source_url = excluded.source_url
where public.rooms.created_by is null;
`;
fs.writeFileSync(path.join(root, "supabase/schema.sql"), sql);
console.log("Wrote supabase/schema.sql with", rooms.length, "starter rooms");
