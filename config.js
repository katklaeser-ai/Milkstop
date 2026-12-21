// App settings. Fill in the two Supabase values to switch from demo mode
// (ratings saved only on this phone) to live mode (everyone sees everything).
// The "anon" key is meant to be public: it is safe to put in this file.
window.APP_CONFIG = {
  appName: "MilkStop",
  supabaseUrl: "https://ewivmppqwuzwcnqmssxs.supabase.co",
  supabaseAnonKey: "sb_publishable_8KT567Pm0aI1RqxbV8Yacw_yx0pmZi5", // public "publishable" key: safe to share
  // Map tiles: "onemap" (official Singapore map) or "osm" (OpenStreetMap, worldwide)
  tiles: "onemap",
  center: [1.3521, 103.8198],
  zoom: 12,
  // Address search: "onemap" (Singapore addresses and postal codes) or "osm" (worldwide)
  geocoder: "onemap",
  geocodeCountry: "sg",
  // Also show nursing rooms that volunteers have mapped on OpenStreetMap
  showOpenStreetMap: true,
  // Area to load OpenStreetMap rooms for: [south, west, north, east]
  osmBounds: [1.15, 103.59, 1.48, 104.1]
};
