/* Location helpers: turn "Austin, TX" into coordinates and measure miles between places.
 * Uses the bundled city list (data/us-cities.js). Nothing is looked up online. */
(function (root) {
  const STATES = {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
    DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
    KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
    MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
    NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
    PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
    VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming"
  };
  const BY_NAME = {};
  for (const [ab, n] of Object.entries(STATES)) BY_NAME[n.toLowerCase()] = ab;
  // Names postings use that differ from the official city name.
  const ALIAS = { "new york|NY": "new york city", "nyc|NY": "new york city", "washington|DC": "washington", "la|CA": "los angeles", "sf|CA": "san francisco" };

  const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\bsaint\b/g, "st").replace(/\bst\.\s*/g, "st ").replace(/\bft\.?\s/g, "fort ").replace(/\bmt\.?\s/g, "mount ")
    .replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

  let MAP = null, LIST = null;
  function load() {
    if (MAP) return;
    MAP = new Map(); LIST = [];
    for (const row of String(root.JPS_CITIES || "").split("\n")) {
      const [st, name, lat, lon] = row.split("|");
      if (!lon) continue;
      const c = { name, st, lat: +lat / 100, lon: +lon / 100 };
      const k = norm(name) + "|" + st;
      if (!MAP.has(k)) MAP.set(k, c);
      LIST.push(c);
    }
  }
  const stateAbbr = (s) => {
    const t = String(s || "").trim();
    if (/^[A-Za-z]{2}$/.test(t) && STATES[t.toUpperCase()]) return t.toUpperCase();
    return BY_NAME[t.toLowerCase()] || "";
  };
  function city(name, st) {
    load();
    st = stateAbbr(st); if (!st) return null;
    let k = norm(name) + "|" + st;
    if (ALIAS[k]) k = ALIAS[k] + "|" + st;
    return MAP.get(k) || null;
  }
  const STATE_RE = Object.values(STATES).sort((a, b) => b.length - a.length).join("|");
  // Every "City, ST" or "City, State" in a piece of text, as known places.
  function places(text) {
    const out = [], t = String(text || "");
    const re = new RegExp("([A-Z][A-Za-z.'\\- ]{1,40}?),\\s*(" + STATE_RE + "|[A-Z]{2})\\b", "g");
    let m;
    while ((m = re.exec(t))) {
      // try the last 1-4 words before the comma, so "Based in Austin, TX" still finds Austin
      const words = m[1].trim().split(/\s+/);
      for (let n = Math.min(4, words.length); n >= 1; n--) {
        const c = city(words.slice(-n).join(" "), m[2]);
        if (c) { out.push(c); break; }
      }
    }
    return out;
  }
  // "Austin, TX", "Austin Texas" or "Austin" + a state → a place, or null.
  function parse(text, fallbackState) {
    const t = String(text || "").trim(); if (!t) return null;
    const found = places(t);
    if (found.length) return found[0];
    const m = t.match(new RegExp("^(.+?)[,\\s]+(" + STATE_RE + "|[A-Za-z]{2})$", "i"));
    if (m) { const c = city(m[1], m[2]); if (c) return c; }
    return fallbackState ? city(t, fallbackState) : null;
  }
  function miles(a, b) {
    const R = 3958.8, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  }
  // Where you want to work: your setting, or your resume's city.
  function home(state) {
    const st = state || {}, loc = (st.settings && st.settings.loc) || {}, p = st.profile || {};
    const typed = String(loc.place || "").trim();
    if (typed) return parse(typed, p.state_abbr || p.state);
    return p.city ? city(p.city, p.state_abbr || p.state) : null;
  }
  const label = (c) => (c ? c.name + ", " + c.st : "");

  root.JPS_GEO = { STATES, stateAbbr, city, places, parse, miles, home, label };
})(typeof self !== "undefined" ? self : globalThis);
