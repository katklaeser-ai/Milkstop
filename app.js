/* MilkStop: map, GPS, search and ratings.
   Data comes from Supabase when config.js has keys (live mode),
   otherwise from data/rooms-sg.json with ratings kept on this device (demo mode). */
(() => {
"use strict";
const CFG = window.APP_CONFIG || {};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = u => /^https:\/\//i.test(String(u || "")) ? String(u) : "";
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};

const AM = [["change","Changing table"],["chair","Nursing chair"],["sofa","Sofa or bench"],["private","Private cubicles"],["lock","Lockable door"],["sink","Sink"],["hot","Hot water"],["warm","Bottle warmer or microwave"],["fridge","Fridge"],["power","Power outlet"],["toilet","Toilet inside"],["play","Play corner"],["dim","Dimmable lights"],["bin","Diaper bin"],["step","Step-free access"],["all","Dads welcome"]];
const AMN = Object.fromEntries(AM);
const KINDS = ["Shopping mall","Department store","MRT or bus interchange","Airport","Museum or library","Park or zoo","Hospital or clinic","Community centre","Other"];
const SIZE = {S:"Small", M:"Medium", L:"Large"};

const S = { rooms: [], reviews: [], photos: [], must: new Set(), me: null, here: null, open: null, draft: null,
            markers: new Map(), meMarker: null, picking: false, newLoc: null, store: null };

/* ---------- data stores ---------- */
function demoStore() {
  return {
    live: false,
    async rooms() {
      let seed = [];
      try { seed = await (await fetch("data/rooms-sg.json")).json(); } catch {}
      return [...seed, ...LS.get("nrf.myRooms", [])];
    },
    async reviews() { return LS.get("nrf.reviews", []); },
    async me() { let id = LS.get("nrf.me", null); if (!id) { id = "local-" + Math.random().toString(36).slice(2); LS.set("nrf.me", id); } return id; },
    async saveReview(r) { const all = LS.get("nrf.reviews", []).filter(x => !(x.room_id === r.room_id && x.user_id === r.user_id)); all.push(r); LS.set("nrf.reviews", all); },
    async deleteReview(roomId, uid) { LS.set("nrf.reviews", LS.get("nrf.reviews", []).filter(x => !(x.room_id === roomId && x.user_id === uid))); },
    async addRoom(room) { room.id = "local-" + Date.now(); const mine = LS.get("nrf.myRooms", []); mine.push(room); LS.set("nrf.myRooms", mine); return room; },
    async report() { return true; },
    async photos() { return LS.get("nrf.photos", []); },
    async addPhoto(roomId, blob) {
      const url = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(blob); });
      const all = LS.get("nrf.photos", []); all.push({ room_id: roomId, user_id: await this.me(), url, created_at: new Date().toISOString() });
      try { localStorage.setItem("nrf.photos", JSON.stringify(all)); } catch { throw new Error("full"); }
    }
  };
}

function supaStore() {
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true } });
  let uid = null;
  async function ensureUser() {
    if (uid) return uid;
    const { data } = await sb.auth.getSession();
    if (data?.session?.user) return (uid = data.session.user.id);
    const res = await sb.auth.signInAnonymously();
    if (res.error) throw res.error;
    return (uid = res.data.user.id);
  }
  return {
    live: true, sb,
    async rooms() { const { data, error } = await sb.from("rooms").select("*").limit(5000); if (error) throw error; return data; },
    async reviews() { const { data, error } = await sb.from("reviews").select("room_id,user_id,stars,clean,privacy,comfort,body,nickname,amenities,created_at").limit(20000); if (error) throw error; return data; },
    async me() { const { data } = await sb.auth.getSession(); return (uid = data?.session?.user?.id || null); },
    async saveReview(r) { const id = await ensureUser(); r.user_id = id; const { error } = await sb.from("reviews").upsert({ ...r, user_id: id }, { onConflict: "room_id,user_id" }); if (error) throw error; return id; },
    async deleteReview(roomId) { const id = await ensureUser(); const { error } = await sb.from("reviews").delete().eq("room_id", roomId).eq("user_id", id); if (error) throw error; },
    async addRoom(room) { await ensureUser(); const { data, error } = await sb.from("rooms").insert(room).select().single(); if (error) throw error; return data; },
    async report(roomId, body) { await ensureUser(); const { error } = await sb.from("reports").insert({ room_id: roomId, body }); if (error) throw error; },
    async photos() {
      const { data, error } = await sb.from("photos").select("room_id,user_id,path,created_at").order("created_at", { ascending: false }).limit(5000); if (error) throw error;
      return data.map(p => ({ ...p, url: sb.storage.from("room-photos").getPublicUrl(p.path).data.publicUrl }));
    },
    async addPhoto(roomId, blob) {
      const id = await ensureUser();
      const path = `${id}/${roomId.replace(/[^\w.-]/g, "_")}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      const up = await sb.storage.from("room-photos").upload(path, blob, { contentType: "image/jpeg", upsert: false }); if (up.error) throw up.error;
      const { error } = await sb.from("photos").insert({ room_id: roomId, path }); if (error) throw error;
    },
    ensureUser
  };
}

async function osmRooms() {
  if (!CFG.showOpenStreetMap) return [];
  const cached = LS.get("nrf.osm", null);
  if (cached && Date.now() - cached.at < 864e5) return cached.rooms;
  const [s, w, n, e] = CFG.osmBounds || [1.15, 103.59, 1.48, 104.1];
  const q = `[out:json][timeout:25];nwr["baby_feeding"~"^(yes|room)$"](${s},${w},${n},${e});out center tags;`;
  try {
    const res = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    const js = await res.json();
    const rooms = (js.elements || []).map(el => {
      const t = el.tags || {}, lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
      if (lat == null) return null;
      const am = [];
      if (t.changing_table === "yes") am.push("change");
      if (t.wheelchair === "yes") am.push("step");
      if (t["baby_feeding:male"] === "yes") am.push("all");
      return { id: `osm-${el.type}-${el.id}`, osm: true, venue: t.name || t["name:en"] || t.operator || "Nursing room", kind: "Other",
        area: t["addr:city"] || "", address: [t["addr:housenumber"], t["addr:street"], t["addr:postcode"]].filter(Boolean).join(" "),
        lat, lng, spot: t.level ? "Level " + t.level : (t.baby_feeding === "room" ? "Dedicated nursing room" : "Space for feeding a baby"),
        hours: t.opening_hours || "", amenities: am, notes: t.description || "", source_url: `https://www.openstreetmap.org/${el.type}/${el.id}` };
    }).filter(Boolean);
    LS.set("nrf.osm", { at: Date.now(), rooms });
    return rooms;
  } catch { return cached?.rooms || []; }
}

/* ---------- helpers ---------- */
function km(a, b) { const R = 6371, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }
function fmtKm(d) { return d < 1 ? Math.round(d * 1000 / 10) * 10 + " m" : d.toFixed(d < 10 ? 1 : 0) + " km"; }
function starStr(v) { const r = Math.round(v); return "★".repeat(r) + `<span>${"★".repeat(5 - r)}</span>`; }
function stats(id) {
  const rs = S.reviews.filter(r => r.room_id === id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const avg = k => { const v = rs.map(r => r[k]).filter(Boolean); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
  return { n: rs.length, s: avg("stars"), c: avg("clean"), p: avg("privacy"), f: avg("comfort"), rs };
}
// What's inside: listed by guides/the person who added the room, plus what parents ticked when rating
function inside(r) {
  const n = new Map();
  for (const a of r.amenities || []) n.set(a, 0);
  for (const v of S.reviews) if (v.room_id === r.id) for (const a of v.amenities || []) if (AMN[a]) n.set(a, (n.get(a) || 0) + 1);
  return n;
}
function roomPhotos(id) { return S.photos.filter(p => p.room_id === id); }
async function shrink(file) {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const sc = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.8));
  } finally { URL.revokeObjectURL(src); }
}
function banner(msg) { $("banner").hidden = !msg; $("banner").textContent = msg || ""; }

/* ---------- map ---------- */
const map = L.map("map", { zoomControl: false, attributionControl: true }).setView(CFG.center || [1.3521, 103.8198], CFG.zoom || 12);
L.control.zoom({ position: "topleft" }).addTo(map);
if (CFG.tiles === "osm") {
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
} else {
  L.tileLayer("https://www.onemap.gov.sg/maps/tiles/Default/{z}/{x}/{y}.png", { minZoom: 11, maxZoom: 19, detectRetina: true,
    attribution: '<a href="https://www.onemap.gov.sg/" target="_blank" rel="noopener">OneMap</a> &copy; contributors | <a href="https://www.sla.gov.sg/" target="_blank" rel="noopener">Singapore Land Authority</a>' }).addTo(map);
}
function pinIcon(r, sel) {
  const st = stats(r.id);
  const label = st.n ? st.s.toFixed(1).replace(/\.0$/, "") : "♥";
  const size = sel ? 42 : r.osm ? 26 : 34;
  return L.divIcon({ className: "", html: `<div class="pin${r.osm ? " osm" : ""}${sel ? " sel" : ""}"><i>${r.osm && !st.n ? "" : esc(label)}</i></div>`, iconSize: [size, size], iconAnchor: [size / 2, size] });
}
function drawMarkers() {
  const keep = new Set(S.rooms.map(r => r.id));
  for (const [id, m] of S.markers) if (!keep.has(id)) { m.remove(); S.markers.delete(id); }
  for (const r of S.rooms) {
    let m = S.markers.get(r.id);
    if (!m) { m = L.marker([r.lat, r.lng], { title: r.venue, keyboard: true }).addTo(map); m.on("click", () => openRoom(r.id)); S.markers.set(r.id, m); }
    m.setLatLng([r.lat, r.lng]); m.setIcon(pinIcon(r, S.open === r.id)); m.setZIndexOffset(S.open === r.id ? 1000 : r.osm ? -100 : 0);
  }
}

/* ---------- list ---------- */
function filtered() {
  const q = $("q").value.trim().toLowerCase();
  let list = S.rooms.filter(r => {
    if (S.must.size) { const ins = inside(r); for (const m of S.must) if (!ins.has(m)) return false; }
    if (q && !q.split(/\s+/).every(w => [r.venue, r.area, r.address, r.spot, r.kind].join(" ").toLowerCase().includes(w))) return false;
    return true;
  }).map(r => ({ r, st: stats(r.id), d: S.here ? km(S.here, r) : null }));
  const so = $("sort").value;
  list.sort((a, b) => so === "az" ? a.r.venue.localeCompare(b.r.venue)
    : so === "most" ? b.st.n - a.st.n || b.st.s - a.st.s
    : so === "top" ? (b.st.s - a.st.s) || (b.st.n - a.st.n)
    : S.here ? a.d - b.d : a.r.venue.localeCompare(b.r.venue));
  return list;
}
function renderList() {
  const list = filtered();
  $("count").textContent = `${list.length} place${list.length === 1 ? "" : "s"}${S.here ? "" : " · tap Near me for distances"}`;
  $("list").innerHTML = list.length ? list.map(({ r, st, d }) => {
    const ph = roomPhotos(r.id)[0], am = [...inside(r).keys()];
    return `<li><button type="button" class="item${ph ? " hasph" : ""}" data-id="${esc(r.id)}">
    ${ph ? `<img class="thumb" src="${esc(ph.url)}" alt="" loading="lazy">` : ""}
    <span class="ib"><span class="it"><h3>${esc(r.venue)}</h3>${d != null ? `<span class="dist">${fmtKm(d)}</span>` : ""}</span>
    <span class="where">${esc(r.spot)}${r.area ? " · " + esc(r.area) : ""}</span>
    <span class="rate">${st.n ? `<span class="stars" aria-label="${st.s.toFixed(1)} of 5 stars">${starStr(st.s)}</span>${st.s.toFixed(1)} <small>(${st.n} rating${st.n === 1 ? "" : "s"})</small>` : `<small class="new">New · no ratings yet</small>`}</span>
    <span class="tags">${r.osm ? '<span class="tag osm">OpenStreetMap</span>' : ""}${r.room_count > 1 ? `<span class="tag">${esc(r.room_count)} rooms</span>` : ""}${am.slice(0, 4).map(a => `<span class="tag">${AMN[a]}</span>`).join("")}${am.length > 4 ? `<span class="tag">+${am.length - 4}</span>` : ""}${!am.length ? '<span class="tag dim">Facilities not listed yet</span>' : ""}</span></span>
  </button></li>`; }).join("") + `<li class="credit">Starter data comes from public parenting guides and mall websites. Each room links to its source. Pins are approximate, so please suggest a fix if one is off.</li>` : `<li class="empty">No rooms match. Try fewer filters, or add one you know.</li>`;
}
function render() { renderList(); drawMarkers(); }

/* ---------- room sheet ---------- */
function pick(key, label) {
  return `<span>${label}</span><span class="pick" role="radiogroup" aria-label="${label}">${[1,2,3,4,5].map(n => `<button type="button" role="radio" aria-checked="${S.draft[key] === n}" aria-label="${n} star${n > 1 ? "s" : ""}" data-pk="${key}" data-n="${n}" class="${n <= S.draft[key] ? "on" : ""}">★</button>`).join("")}</span>`;
}
function openRoom(id) {
  const r = S.rooms.find(x => x.id === id); if (!r) return;
  S.open = id;
  const mine = S.reviews.find(x => x.room_id === id && x.user_id === S.me);
  S.draft = { stars: mine?.stars || 0, clean: mine?.clean || 0, privacy: mine?.privacy || 0, comfort: mine?.comfort || 0, body: mine?.body || "",
              nickname: mine?.nickname || LS.get("nrf.nick", ""), am: new Set(mine?.amenities || []), files: [] };
  drawRoom(); drawMarkers();
  if (!$("roomDlg").open) $("roomDlg").showModal();
  $("roomDlg").scrollTop = 0;
  map.panTo([r.lat, r.lng], { animate: true });
}
function previews() {
  const el = $("rPrev"); if (!el) return;
  el.innerHTML = S.draft.files.map((f, i) => `<span class="pv"><img src="${f.url}" alt="Photo ${i + 1} to upload"><button type="button" class="pvx" data-rm="${i}" aria-label="Remove photo ${i + 1}">×</button></span>`).join("");
  $("rPhotoBtn").hidden = S.draft.files.length >= 3;
}
function drawRoom() {
  const r = S.rooms.find(x => x.id === S.open); if (!r) return;
  const st = stats(r.id), ins = inside(r), photos = roomPhotos(r.id);
  const mine = S.reviews.find(x => x.room_id === r.id && x.user_id === S.me);
  const d = S.here ? km(S.here, r) : null;
  const gmaps = `https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lng}`;
  const src = safeUrl(r.source_url);
  const known = AM.filter(([k]) => ins.has(k)), unknown = AM.filter(([k]) => !ins.has(k));
  const who = k => { const n = ins.get(k); return n ? `<small>${n} parent${n === 1 ? "" : "s"}</small>` : `<small>${r.osm ? "map" : "guide"}</small>`; };
  $("roomBody").innerHTML = `
  <div class="sh"><div><h2 id="rTitle">${esc(r.venue)}</h2><p>${esc(r.kind)}${r.area ? " · " + esc(r.area) : ""}${d != null ? " · " + fmtKm(d) + " away" : ""}</p></div><button class="x" type="button" data-close aria-label="Close">×</button></div>
  <div class="sb">
    ${photos.length ? `<div class="gal" aria-label="Photos">${photos.map((p, i) => `<button type="button" class="gi" data-ph="${i}"><img src="${esc(p.url)}" alt="Photo ${i + 1} of the nursing room" loading="lazy"></button>`).join("")}</div>`
      : `<button type="button" class="nophoto" id="goPhoto"><span>📷</span><b>No photos yet</b><small>Been here? Add the first photo</small></button>`}
    <div class="where2"><small>Where to find it</small>${esc(r.spot || "Not described yet")}${r.address ? `<small style="margin-top:4px">${esc(r.address)}</small>` : ""}</div>
    <div class="acts l"><a class="btn pink" href="${gmaps}" target="_blank" rel="noopener">Directions</a><button class="btn ghost" type="button" id="goRate">${mine ? "Edit my rating" : "Rate it"}</button></div>
    <div class="facts">
      <div class="fact"><b>${st.n ? st.s.toFixed(1) + " ★" : "New"}</b><span>${st.n ? st.n + " rating" + (st.n === 1 ? "" : "s") : "No ratings yet"}</span></div>
      <div class="fact"><b>${esc(SIZE[r.size] || "?")}</b><span>${r.sqm ? esc(r.sqm) + " m²" : "Size"}</span></div>
      <div class="fact"><b>${r.room_count ? esc(r.room_count) : "?"}</b><span>Rooms here</span></div>
      <div class="fact"><b>${r.seats ? esc(r.seats) : "?"}</b><span>Nursing seats</span></div>
    </div>
    ${r.hours ? `<p class="ok" style="margin:0">Open: ${esc(r.hours)}</p>` : ""}
    <div><h3 class="h">What's inside</h3>
      ${known.length ? `<ul class="am">${known.map(([k, n]) => `<li>${n} ${who(k)}</li>`).join("")}</ul>` : `<p class="ok" style="margin:0 0 6px">Nobody has listed the facilities yet. If you've been here, tick what you saw when you rate it.</p>`}
      ${unknown.length && known.length ? `<details class="unk"><summary>${unknown.length} more not reported yet</summary><ul class="am">${unknown.map(([, n]) => `<li class="no">${n}</li>`).join("")}</ul></details>` : ""}
    </div>
    ${r.notes ? `<div><h3 class="h">Good to know</h3><p style="margin:0;white-space:pre-line">${esc(r.notes)}</p></div>` : ""}
    ${st.n ? `<div><h3 class="h">Parents' ratings</h3><div class="bars">${[["s","Overall"],["c","Clean"],["p","Privacy"],["f","Comfort"]].map(([k, l]) => `<div class="br"><span>${l}</span><div><i style="width:${(st[k] / 5 * 100).toFixed(0)}%"></i></div><span>${st[k] ? st[k].toFixed(1) : "–"}</span></div>`).join("")}</div></div>` : ""}
    <div id="rateBox" class="ratebox"><h3 class="h">${mine ? "Your rating" : "Been here? Rate it"}</h3>
      <div class="form" style="padding:0">
        <div class="pr">${pick("stars", "Overall")}${pick("clean", "Clean")}${pick("privacy", "Privacy")}${pick("comfort", "Comfort")}</div>
        <fieldset><legend>What did you see inside?</legend><div class="amchips">${AM.map(([k, n]) => `<button type="button" class="chip sm" data-am="${k}" aria-pressed="${S.draft.am.has(k)}">${n}</button>`).join("")}</div></fieldset>
        <div><b class="lbl">Photos (up to 3)</b><div class="pvs"><span id="rPrev"></span><button type="button" class="addph" id="rPhotoBtn" aria-label="Add photos">＋<small>Add photo</small></button></div>
          <input type="file" id="rFile" accept="image/*" multiple hidden><p class="src" style="margin:4px 0 0">Please photograph the room only, with no people in the picture.</p></div>
        <label>Your review (optional)<textarea id="rBody" rows="3" maxlength="500" placeholder="Clean? Easy to find? Busy?">${esc(S.draft.body)}</textarea></label>
        <label>Your name (optional)<input id="rNick" maxlength="30" value="${esc(S.draft.nickname)}" placeholder="e.g. Mei's mum"></label>
        <p class="err" id="rErr"></p>
        <div class="acts">${mine ? '<button class="btn ghost sm" type="button" id="rDel">Remove</button>' : ""}<button class="btn pink" type="button" id="rSave">${mine ? "Update rating" : "Post rating"}</button></div>
      </div></div>
    <div><h3 class="h">Reviews</h3><div>${st.rs.length ? st.rs.map(x => `<div class="rev"><span class="stars">${starStr(x.stars)}</span> <b>${esc(x.user_id === S.me ? "You" : x.nickname || "A parent")}</b> <small>${x.created_at ? new Date(x.created_at).toLocaleDateString() : ""}</small>${x.body ? `<p>${esc(x.body)}</p>` : ""}</div>`).join("") : '<p class="src" style="margin:0">No reviews yet. Yours will be the first!</p>'}</div></div>
    <details><summary><b>Something wrong or out of date?</b></summary>
      <div class="form" style="padding:10px 0 0"><label>Tell us what to fix<textarea id="fixBody" rows="3" maxlength="600" placeholder="e.g. The room moved to Level 3, or the pin is on the wrong building"></textarea></label>
      <p class="err" id="fixErr"></p><div class="acts"><button class="btn ghost sm" type="button" id="fixSend">Send</button></div></div></details>
    <p class="src" style="margin:0">${r.osm ? "From OpenStreetMap volunteers. " : ""}${src ? `Source: <a href="${esc(src)}" target="_blank" rel="noopener">${esc(new URL(src).hostname.replace(/^www\./, ""))}</a>. ` : ""}Details can change, so check the mall directory if you're unsure.</p>
  </div>`;
  previews();
}

async function saveReview(del) {
  const err = $("rErr"); err.textContent = "";
  S.draft.body = $("rBody").value.trim(); S.draft.nickname = $("rNick").value.trim();
  const files = S.draft.files;
  if (!del && !S.draft.stars && !files.length) { err.textContent = "Please pick an overall star rating."; return; }
  LS.set("nrf.nick", S.draft.nickname);
  const btn = del ? $("rDel") : $("rSave"); btn.disabled = true;
  try {
    if (del) { await S.store.deleteReview(S.open, S.me); }
    else {
      if (files.length) {
        btn.textContent = "Uploading photos…";
        for (const f of files) await S.store.addPhoto(S.open, f.blob);
        files.forEach(f => URL.revokeObjectURL(f.url)); S.draft.files = [];
        S.photos = await S.store.photos();
      }
      if (S.draft.stars) {
        const r = { room_id: S.open, user_id: S.me, stars: S.draft.stars, clean: S.draft.clean || null, privacy: S.draft.privacy || null, comfort: S.draft.comfort || null,
                    body: S.draft.body.slice(0, 500), nickname: S.draft.nickname.slice(0, 30), amenities: [...S.draft.am], created_at: new Date().toISOString() };
        const id = await S.store.saveReview(r); if (id) S.me = id;
      }
    }
    S.reviews = await S.store.reviews();
    if (del) S.draft = { stars: 0, clean: 0, privacy: 0, comfort: 0, body: "", nickname: S.draft.nickname, am: new Set(), files: [] };
    drawRoom(); render();
    $("rErr").textContent = ""; const ok = document.createElement("p"); ok.className = "ok"; ok.textContent = del ? "Your rating was removed." : "Thank you! Other parents can see it now."; $("rErr").after(ok);
  } catch (e) {
    err.textContent = e?.message === "full" ? "This phone's storage for demo photos is full." : "Couldn't save. Please check your connection and try again.";
    btn.disabled = false; btn.textContent = "Try again";
  }
}

/* ---------- address search ---------- */
async function geocode(q) {
  if (CFG.geocoder !== "osm") {
    try {
      const u = "https://www.onemap.gov.sg/api/common/elastic/search?returnGeom=Y&getAddrDetails=Y&pageNum=1&searchVal=" + encodeURIComponent(q);
      const js = await (await fetch(u)).json();
      const out = (js.results || []).map(x => ({ lat: +x.LATITUDE, lng: +x.LONGITUDE,
        label: x.SEARCHVAL && x.SEARCHVAL !== "NIL" ? x.SEARCHVAL : x.ADDRESS, sub: x.ADDRESS })).filter(x => isFinite(x.lat) && x.lat);
      if (out.length) return dedupe(out);
    } catch {}
  }
  const u = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=" + encodeURIComponent(q) + (CFG.geocodeCountry ? "&countrycodes=" + CFG.geocodeCountry : "");
  const js = await (await fetch(u, { headers: { "Accept-Language": "en" } })).json();
  return dedupe(js.map(x => ({ lat: +x.lat, lng: +x.lon, label: x.name || x.display_name.split(",")[0], sub: x.display_name })));
}
function dedupe(list) { const seen = new Set(); return list.filter(x => { const k = x.label + "|" + x.lat.toFixed(4); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5); }
function addrButton() {
  const q = $("q").value.trim(), b = $("nearAddr");
  $("addrRes").hidden = true;
  b.hidden = q.length < 3; b.textContent = `📍 Find rooms near “${q}”`;
}
async function findAddress() {
  const q = $("q").value.trim(); if (q.length < 3) return;
  const b = $("nearAddr"), box = $("addrRes"); b.disabled = true; b.textContent = "Looking up the address…";
  try {
    const res = await geocode(q);
    if (!res.length) { box.innerHTML = '<p class="src">No address found. Try a street name, building or 6-digit postal code.</p>'; box.hidden = false; }
    else if (res.length === 1) useOrigin(res[0]);
    else { S.addrHits = res; box.innerHTML = res.map((x, i) => `<button type="button" data-hit="${i}"><b>${esc(x.label)}</b><small>${esc(x.sub)}</small></button>`).join(""); box.hidden = false; }
  } catch { box.innerHTML = '<p class="err">Couldn\'t look up the address. Please check your connection.</p>'; box.hidden = false; }
  b.disabled = false; b.textContent = `📍 Find rooms near “${q}”`; b.hidden = !box.hidden;
}
function setOriginMarker(kind) {
  const html = kind === "gps" ? '<div class="me"></div>' : '<div class="home">📍</div>';
  if (S.meMarker) S.meMarker.remove();
  S.meMarker = L.marker([S.here.lat, S.here.lng], { icon: L.divIcon({ className: "", html, iconSize: [24, 24], iconAnchor: [12, kind === "gps" ? 12 : 24] }), interactive: false, zIndexOffset: 2000 }).addTo(map);
}
function useOrigin(x) {
  S.here = { lat: x.lat, lng: x.lng }; S.hereKind = "addr";
  $("q").value = ""; $("nearAddr").hidden = true; $("addrRes").hidden = true;
  $("originTxt").textContent = "Nearest to: " + x.label; $("origin").hidden = false;
  setOriginMarker("addr"); afterOrigin();
}
function afterOrigin() {
  $("sort").value = "near"; renderList();
  const near = filtered().slice(0, 3).map(x => [x.r.lat, x.r.lng]);
  if (near.length) map.fitBounds(L.latLngBounds([[S.here.lat, S.here.lng], ...near]).pad(0.25), { maxZoom: 16 });
  else map.setView([S.here.lat, S.here.lng], 15);
  $("list").scrollTop = 0;
}

/* ---------- GPS ---------- */
function locate(quiet) {
  if (!navigator.geolocation) { if (!quiet) banner("Your browser can't share its location."); return; }
  $("locateBtn").disabled = true;
  navigator.geolocation.getCurrentPosition(p => {
    $("locateBtn").disabled = false;
    S.here = { lat: p.coords.latitude, lng: p.coords.longitude }; S.hereKind = "gps";
    setOriginMarker("gps");
    $("originTxt").textContent = "Nearest to: your location"; $("origin").hidden = false;
    afterOrigin();
    banner("");
  }, e => {
    $("locateBtn").disabled = false;
    if (!quiet) banner(e.code === 1 ? "Location is turned off for this site. Allow it in your browser settings to see rooms near you." : "Couldn't find your location. Please try again.");
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}

/* ---------- add room ---------- */
function showLoc() { $("aLoc").textContent = S.newLoc ? `Pin set at ${S.newLoc.lat.toFixed(5)}, ${S.newLoc.lng.toFixed(5)}` : "No location yet: use GPS if you're there now, or pick it on the map"; }
function startPick() {
  S.picking = true; $("addDlg").close();
  if (S.newLoc) map.setView([S.newLoc.lat, S.newLoc.lng], 17); else if (S.here) map.setView([S.here.lat, S.here.lng], 17);
  $("crosshair").hidden = false; $("pickHint").hidden = false;
}
function endPick(ok) {
  if (ok) { const c = map.getCenter(); S.newLoc = { lat: c.lat, lng: c.lng }; }
  S.picking = false; $("crosshair").hidden = true; $("pickHint").hidden = true; showLoc(); $("addDlg").showModal();
}

/* ---------- events ---------- */
$("aKind").innerHTML = KINDS.map(k => `<option>${k}</option>`).join("");
$("chips").innerHTML = AM.map(([k, n]) => `<button type="button" class="chip" aria-pressed="false" data-k="${k}">${n}</button>`).join("");
$("aAm").innerHTML = AM.map(([k, n]) => `<label><input type="checkbox" id="am-${k}" value="${k}">${n}</label>`).join("");
if (CFG.appName) { $("appName").textContent = CFG.appName; document.title = CFG.appName; }

document.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.close != null) { t.closest("dialog").close(); return; }
  if (t.dataset.hit != null) { useOrigin(S.addrHits[+t.dataset.hit]); return; }
  if (t.dataset.am) { const k = t.dataset.am; S.draft.am.has(k) ? S.draft.am.delete(k) : S.draft.am.add(k); t.setAttribute("aria-pressed", S.draft.am.has(k)); return; }
  if (t.dataset.rm != null) { const f = S.draft.files.splice(+t.dataset.rm, 1)[0]; if (f) URL.revokeObjectURL(f.url); previews(); return; }
  if (t.dataset.ph != null) { showPhoto(+t.dataset.ph); return; }
  if (t.classList.contains("chip")) { const k = t.dataset.k; S.must.has(k) ? S.must.delete(k) : S.must.add(k); t.setAttribute("aria-pressed", S.must.has(k)); renderList(); return; }
  if (t.classList.contains("item")) { openRoom(t.dataset.id); return; }
  if (t.dataset.pk) { const k = t.dataset.pk; S.draft[k] = +t.dataset.n;
    t.parentElement.querySelectorAll("button").forEach(b => { b.classList.toggle("on", +b.dataset.n <= S.draft[k]); b.setAttribute("aria-checked", +b.dataset.n === S.draft[k]); }); return; }
  switch (t.id) {
    case "rSave": saveReview(false); break;
    case "nearAddr": findAddress(); break;
    case "originX": S.here = null; S.hereKind = null; if (S.meMarker) { S.meMarker.remove(); S.meMarker = null; } $("origin").hidden = true; renderList(); break;
    case "goRate": $("rateBox").scrollIntoView({ behavior: "smooth", block: "start" }); break;
    case "goPhoto": $("rateBox").scrollIntoView({ behavior: "smooth", block: "start" }); $("rFile").click(); break;
    case "rPhotoBtn": $("rFile").click(); break;
    case "lbPrev": showPhoto(S.lb - 1); break;
    case "lbNext": showPhoto(S.lb + 1); break;
    case "rDel": saveReview(true); break;
    case "locateBtn": locate(false); break;
    case "addBtn": $("aErr").textContent = ""; showLoc(); $("addDlg").showModal(); break;
    case "aPick": startPick(); break;
    case "pickOk": endPick(true); break;
    case "pickCancel": endPick(false); break;
    case "aGps":
      t.disabled = true;
      navigator.geolocation?.getCurrentPosition(p => { t.disabled = false; S.newLoc = { lat: p.coords.latitude, lng: p.coords.longitude }; showLoc(); },
        () => { t.disabled = false; $("aLoc").textContent = "Couldn't get your location. Try Pick on map instead."; }, { enableHighAccuracy: true, timeout: 12000 });
      break;
    case "fixSend": {
      const body = $("fixBody").value.trim(); if (!body) { $("fixErr").textContent = "Please describe what's wrong."; return; }
      t.disabled = true;
      S.store.report(S.open, body.slice(0, 600)).then(() => { t.closest("details").innerHTML = '<p class="ok">Thank you! We\'ll check and fix it.</p>'; })
        .catch(() => { t.disabled = false; $("fixErr").textContent = "Couldn't send. Please try again."; });
      break;
    }
  }
});
function showPhoto(i) {
  const ps = roomPhotos(S.open); if (!ps.length) return;
  S.lb = (i + ps.length) % ps.length;
  $("lbImg").src = ps[S.lb].url; $("lbCount").textContent = `${S.lb + 1} / ${ps.length}`;
  $("lbPrev").hidden = $("lbNext").hidden = ps.length < 2;
  if (!$("photoDlg").open) $("photoDlg").showModal();
}
$("photoDlg").addEventListener("keydown", e => { if (e.key === "ArrowLeft") showPhoto(S.lb - 1); if (e.key === "ArrowRight") showPhoto(S.lb + 1); });
document.addEventListener("change", async e => {
  if (e.target.id !== "rFile") return;
  const picked = [...e.target.files].filter(f => f.type.startsWith("image/")).slice(0, 3 - S.draft.files.length);
  e.target.value = "";
  for (const f of picked) {
    try { const blob = await shrink(f); if (blob) S.draft.files.push({ blob, url: URL.createObjectURL(blob) }); }
    catch { $("rErr").textContent = "One photo couldn't be read. Please try a different one."; }
  }
  previews();
});
$("roomDlg").addEventListener("close", () => { S.open = null; drawMarkers(); });
$("sort").addEventListener("input", renderList);
$("q").addEventListener("input", () => { renderList(); addrButton(); });
$("searchForm").addEventListener("submit", e => { e.preventDefault(); const f = filtered(); if (!f.length || /^\d{6}$/.test($("q").value.trim())) { findAddress(); return; } if (f.length === 1) openRoom(f[0].r.id); else if (f.length) map.fitBounds(L.latLngBounds(f.map(x => [x.r.lat, x.r.lng])).pad(0.2), { maxZoom: 16 }); $("q").blur(); });

$("addForm").addEventListener("submit", async e => {
  e.preventDefault(); const err = $("aErr"); err.textContent = "";
  const v = id => $(id).value.trim();
  if (!S.newLoc) { err.textContent = "Please set where the room is (GPS or Pick on map)."; return; }
  const room = { venue: v("aVenue").slice(0, 80), kind: v("aKind"), area: v("aArea").slice(0, 60), address: v("aAddr").slice(0, 140), spot: v("aSpot").slice(0, 160),
    lat: +S.newLoc.lat.toFixed(6), lng: +S.newLoc.lng.toFixed(6), size: v("aSize") || null, seats: v("aSeats") ? Math.max(0, Math.min(50, parseInt(v("aSeats"), 10) || 0)) : null,
    hours: v("aHours").slice(0, 60), notes: v("aNotes").slice(0, 600), amenities: AM.map(a => a[0]).filter(k => $("am-" + k).checked) };
  $("aSave").disabled = true;
  try {
    const saved = await S.store.addRoom(room);
    S.rooms.push(saved); $("addForm").reset(); S.newLoc = null; $("addDlg").close(); render(); openRoom(saved.id);
  } catch { err.textContent = "Couldn't save the room. Please check your connection and try again."; }
  $("aSave").disabled = false;
});

/* ---------- start ---------- */
(async () => {
  const live = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
  S.store = live ? supaStore() : demoStore();
  if (!live) banner("Demo mode: your ratings are saved on this phone only until the database is connected.");
  try {
    const [rooms, reviews, me, photos] = await Promise.all([S.store.rooms(), S.store.reviews(), S.store.me(), S.store.photos().catch(() => [])]);
    S.rooms = rooms.filter(r => isFinite(r.lat) && isFinite(r.lng)); S.reviews = reviews; S.me = me; S.photos = photos;
  } catch { banner("Couldn't load rooms. Please check your connection and reload."); }
  render();
  osmRooms().then(extra => {
    const have = S.rooms.map(r => ({ lat: r.lat, lng: r.lng }));
    // skip OSM entries within 60 m of a room we already list
    const add = extra.filter(o => !have.some(h => km(h, o) < 0.06));
    if (add.length) { S.rooms.push(...add); render(); }
  });
  try { const p = await navigator.permissions?.query({ name: "geolocation" }); if (p?.state === "granted") locate(true); } catch {}
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "visible" && S.store.live) { try { [S.reviews, S.photos] = await Promise.all([S.store.reviews(), S.store.photos().catch(() => S.photos)]); render(); if (S.open && !$("roomDlg").contains(document.activeElement)) drawRoom(); } catch {} }
  });
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
})();
