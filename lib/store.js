/* Storage + shared helpers. Works in the extension (chrome.storage.local) and,
 * as a fallback, as a plain web page (localStorage), so the dashboard can be previewed anywhere. */
(function (root) {
  const SEED = root.JPS_SEED;
  const KEY = "jps_state_v1";
  const hasChrome = typeof chrome !== "undefined" && chrome.storage && chrome.storage.local;

  const clone = (o) => JSON.parse(JSON.stringify(o));

  function defaults() {
    const answers = {};
    for (const [k, a] of Object.entries(SEED.ANSWERS)) answers[k] = { short: a.short, long: a.long, approved: !!a.approved };
    const profile = {};
    for (const g of Object.values(SEED.PROFILE)) for (const [k, f] of Object.entries(g.fields)) profile[k] = f.value;
    return {
      version: 1,
      profile,
      answers,
      coverLetter: SEED.COVER_LETTER,
      skills: clone(SEED.SKILLS),
      tracker: {},         // jobId -> {status, applied, conf, notes, updated}
      jobEdits: {},        // jobId -> {url}
      activeJobId: null,
      settings: { provider: "anthropic", apiKey: "", model: "claude-sonnet-5-5", baseUrl: "", perDay: SEED.SPRINT.perDay, autoAI: true,
        loc: { place: "", radius: 50, remote: "include", hideFar: false } },
      // ---- built from your resume on the Setup screen
      setupDone: false,
      resumeText: "",      // the text of your resume: the only facts the AI may use
      facts: "",           // same, cleaned up / summarized by AI when a key is set
      experience: [],      // [{title, company, location, start, end, summary}]
      tracks: clone(SEED.TRACKS),   // resume versions: id -> {label, keywords[]}
      keywords: [],        // what you're looking for: used for fit scores
      searches: [],        // [[label, query]] quick Handshake searches
      targetRoles: [],
      parsedBy: "",        // "ai" | "basic"
      files: {},           // kind -> {name, size, added}  (bytes live under their own key)
      learned: {},         // id -> answer you gave to a question the app didn't know
      learnedProfile: {},  // profile key -> {from, at}  (Profile answers picked up from your forms)
      found: {},           // Handshake job id -> job you looked at / imported, not yet in your queue
      customJobs: {}       // id -> every job in your queue
    };
  }

  function merge(base, saved) {
    if (!saved) return base;
    const out = { ...base, ...saved };
    for (const k of ["profile", "answers", "settings", "tracker", "jobEdits", "files", "skills", "learned", "learnedProfile", "found", "customJobs", "tracks"]) out[k] = { ...base[k], ...(saved[k] || {}) };
    for (const k of Object.keys(base.answers)) out.answers[k] = { ...base.answers[k], ...((saved.answers || {})[k] || {}) };
    return out;
  }

  async function rawGet(key) {
    if (hasChrome) return (await chrome.storage.local.get(key))[key];
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : undefined; } catch (e) { return undefined; }
  }
  async function rawSet(key, val) {
    if (hasChrome) return chrome.storage.local.set({ [key]: val });
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { console.warn("storage failed", e); }
  }
  async function rawDel(key) {
    if (hasChrome) return chrome.storage.local.remove(key);
    try { localStorage.removeItem(key); } catch (e) {}
  }

  let queue = Promise.resolve();
  const Store = {
    async load() { return merge(defaults(), await rawGet(KEY)); },
    async save(state) { state.savedAt = new Date().toISOString(); await rawSet(KEY, state); return state; },
    // One change at a time: overlapping read-modify-write saves would otherwise overwrite each other.
    update(fn) {
      const run = queue.then(async () => { const s = await Store.load(); const r = (await fn(s)) || s; return Store.save(r); });
      queue = run.catch(() => {});
      return run;
    },
    async reset() { await rawDel(KEY); return Store.load(); },
    async putFile(kind, file) {   // file: {name, mime, b64}
      await rawSet("jps_file_" + kind, file);
      await Store.update((s) => { s.files[kind] = { name: file.name, size: Math.round(file.b64.length * 0.75), added: new Date().toISOString() }; });
    },
    async getFile(kind) { return rawGet("jps_file_" + kind); },
    async delFile(kind) { await rawDel("jps_file_" + kind); await Store.update((s) => { delete s.files[kind]; }); },
    defaults
  };

  // ---- helpers shared by dashboard, popup and background
  const H = {
    jobs(state) {
      const extra = Object.values(state.customJobs || {}).sort((a, b) => a.n - b.n);
      return SEED.JOBS.concat(extra).map((j) => ({ ...j, ...(state.jobEdits[j.id] || {}), t: state.tracker[j.id] || { status: "queued" } }));
    },
    total(state) { return SEED.JOBS.length + Object.keys(state.customJobs || {}).length; },
    // One group for every job in your queue.
    dayGroups(state) {
      const g = SEED.SPRINT.days.map((d) => ({ ...d }));
      if (Object.keys(state.customJobs || {}).length) g.push({ day: 8, label: "Your queue", theme: "Jobs you added", date: "" });
      return g;
    },
    // Employer details: the plan's employers, or one built from an added job.
    emp(j) {
      return SEED.EMPLOYERS[j.employerKey] || { name: j.employer, portal: j.portal || (j.hsId ? "Handshake" : "Employer's site"), account: j.applyType === "handshake" ? "Apply on Handshake" : j.hsId ? "Employer's site (Apply externally on Handshake)" : "Employer's careers site",
        docs: j.docs || "Check the posting for documents", url: j.url || "", domains: j.domains || [] };
    },
    job(state, id) { return H.jobs(state).find((j) => j.id === id); },
    todayISO(d) { d = d || new Date(); const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); },
    sprintDay(d) {
      const t = H.todayISO(d), days = SEED.SPRINT.days;
      if (!days.length) return 0;
      if (t < days[0].date) return 1;
      const i = days.findIndex((x) => x.date === t);
      return i >= 0 ? days[i].day : days.length;
    },
    daysLeft(iso) { const a = new Date(H.todayISO() + "T00:00:00"), b = new Date(iso + "T00:00:00"); return Math.round((b - a) / 86400000); },
    addDays(iso, n) { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); },
    fmtDate(iso) { if (!iso) return ""; const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined }); },
    roleShort(r) { return String(r || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/,?\s*(Summer|Spring|Fall|Winter)\s*20\d\d.*$/i, "").replace(/\s+/g, " ").trim(); },
    fullName(state) { const p = state.profile; return [p.first_name, p.last_name].filter(Boolean).join(" ") || "the applicant"; },
    trackLabel(state, id) { const t = (state.tracks || {})[id] || (state.tracks || {}).main; return t ? t.label : "Main resume"; },
    fillTokens(text, job) {
      if (!job) return text;
      return text.replace(/\{company\}/g, job.employer).replace(/\{role\}/g, H.roleShort(job.role));
    },
    done(st) { return ["submitted", "skipped", "ineligible", "closed"].includes(st); },
    STATUS: {
      queued: "Queued", progress: "In progress", submitted: "Submitted", skipped: "Skipped",
      ineligible: "Ineligible", closed: "Posting closed", interview: "Interview", rejected: "Rejected", offer: "Offer"
    },
    detectEmployer(url) {
      if (!url) return null;
      const u = url.toLowerCase();
      for (const [k, e] of Object.entries(SEED.EMPLOYERS)) if ((e.domains || []).some((d) => u.includes(d.toLowerCase()))) return k;
      return null;
    },

    // ---------------------------------------------------------------- Handshake jobs: fit score
    words(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9+#. ]/g, " ").split(/\s+/).filter((w) => w.length > 1); },
    sameJob(a, b) {
      // same employer and mostly the same title words
      const n = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!n(a.employer) || !n(b.employer)) return false;
      if (!(n(a.employer).includes(n(b.employer).slice(0, 8)) || n(b.employer).includes(n(a.employer).slice(0, 8)))) return false;
      const stop = new Set(["intern", "internship", "2027", "summer", "spring", "fall", "the", "and", "of", "co", "op", "program"]);
      const A = new Set(H.words(a.role || a.title).filter((w) => !stop.has(w))), B = new Set(H.words(b.role || b.title).filter((w) => !stop.has(w)));
      let i = 0; for (const w of A) if (B.has(w)) i++;
      return i / Math.max(1, Math.min(A.size, B.size)) >= 0.6;
    },
    inQueue(state, f) { return H.jobs(state).find((j) => (f.hsId && j.hsId === f.hsId) || H.sameJob(j, f)) || null; },
    // Which resume version fits this job best (by the keywords setup gave each version).
    guessTrack(f, state) {
      const tracks = Object.entries((state && state.tracks) || { main: {} });
      if (tracks.length <= 1) return tracks[0] ? tracks[0][0] : "main";
      const t = (String(f.title || f.role || "") + " " + String(f.title || f.role || "") + " " + String(f.description || "").slice(0, 1500)).toLowerCase();
      let best = "main", bestN = 0;
      for (const [id, tr] of tracks) {
        const n = (tr.keywords || []).reduce((acc, k) => acc + (k && t.includes(String(k).toLowerCase()) ? 1 : 0), 0);
        if (n > bestN) { best = id; bestN = n; }
      }
      return best;
    },
    // Score 0-100 for how well a job fits you, with the reasons and any red flags.
    scoreJob(f, state) {
      state = state || { profile: {}, keywords: [], skills: {} };
      const p = state.profile || {};
      const quals0 = (x) => (x.quals || []).join(" ").toLowerCase();
      const title = String(f.title || f.role || "").toLowerCase(), all = (title + " " + (f.description || "") + " " + (f.glance || "")).toLowerCase();
      let s = 40; const why = [], flags = [];
      const esc = (w) => String(w).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const has = (w, where) => w && new RegExp("(^|[^a-z0-9])" + esc(w) + "($|[^a-z0-9])").test(where);
      // what you're looking for (target roles / keywords from your resume)
      const targets = (state.keywords || []).filter(Boolean);
      const titleHits = targets.filter((w) => has(w, title));
      if (titleHits.length) { s += Math.min(28, 16 + titleHits.length * 6); why.push("matches " + titleHits.slice(0, 2).join(", ")); }
      // your skills mentioned in the posting
      const skills = [...new Set(Object.values(state.skills || {}).flat().map((x) => String(x).split(/[(/]/)[0].trim()).filter((x) => x.length > 1))];
      const skillHits = skills.filter((w) => has(w, all));
      if (skillHits.length) { s += Math.min(16, skillHits.length * 4); why.push("uses your skills (" + skillHits.slice(0, 3).join(", ") + ")"); }
      // career stage
      const gradYear = parseInt(p.grad_year, 10), thisYear = new Date().getFullYear();
      const recentGrad = gradYear && gradYear >= thisYear - 1;
      const yrsMine = parseFloat(p.years_experience) || 0;
      if (recentGrad && /new grad|entry[- ]level|early career|university grad|graduate program|recent grad/.test(all) && !/intern/.test(title)) { s += 10; why.push("new-grad / early career"); }
      // location: distance from where you want to work, your search radius, and remote preference
      const L = H.locFit(f, state);
      s += L.points; if (L.why) why.push(L.why); if (L.flag) flags.push(L.flag);
      if (f.pay && /\$/.test(f.pay)) s += 3;
      // red flags
      if (/\b(senior|sr\.?|staff|principal|lead|manager|director|head of)\b/.test(title) && yrsMine < 5) { s -= 30; flags.push("senior-level title"); }
      const deg = String(p.degree || "").toLowerCase();
      if (/\b(phd|ph\.d|doctoral)\b/.test(title + " " + quals0(f)) && !/ph\.?d|doctor/.test(deg)) { s -= 25; flags.push("needs a PhD"); }
      else if (/\b(master'?s|ms student|graduate student)\b/.test(title + " " + quals0(f)) && !/master|m\.s|m\.a|mba|ph\.?d/.test(deg)) { s -= 20; flags.push("needs a graduate degree"); }
      const yrs = all.match(/(\d+)\+?\s*(?:-\s*\d+\s*)?years? of (?:professional |relevant |industry |work )?experience/);
      if (yrs && +yrs[1] >= Math.max(3, yrsMine + 2)) { s -= 15; flags.push(yrs[1] + "+ years experience asked"); }
      const quals = (f.quals || []).join(" | ").toLowerCase();
      if (/\b(freshman|sophomore|junior)\b/.test(quals) && !/senior/.test(quals) && recentGrad) { s -= 10; flags.push("asks for " + (quals.match(/freshman|sophomore|junior/) || [""])[0] + " standing"); }
      if (/\b(intern|internship|co-?op)\b/.test(title) && /currently enrolled|must be enrolled|returning (to school|student)|enrolled (after|following)/.test(all) && /^no/i.test(p.enrolled_after || "")) { s -= 15; flags.push("requires current enrollment"); }
      if (/(\d\.\d)\s*gpa/.test(quals)) { const g = +quals.match(/(\d\.\d)\s*gpa/)[1]; const mine = parseFloat(p.gpa); if (mine && mine < g) { s -= 10; flags.push(g.toFixed(1) + " GPA minimum"); } else why.push(g.toFixed(1) + " GPA minimum"); }
      if (/clearance/.test(all)) flags.push("security clearance");
      if (/u\.?s\.? citizen/.test(all)) flags.push("U.S. citizenship");
      if (f.closes) { const d = H.daysLeft(f.closes); if (d < 0) { s -= 50; flags.push("deadline passed"); } else if (d <= 5) why.push("closes in " + d + "d"); }
      if (f.applyType === "handshake") { s += 3; why.push("quick apply on Handshake"); }
      return { score: Math.max(0, Math.min(100, Math.round(s))), why: why.slice(0, 5), flags, miles: L.miles, remote: L.remote };
    },
    // Re-score every found and queued job, e.g. after you change your location or radius.
    rescore(state) {
      let n = 0;
      for (const f of Object.values(state.found || {})) {
        const sc = H.scoreJob(f, state);
        Object.assign(f, { score: sc.score, why: sc.why, flags: sc.flags, miles: sc.miles }); n++;
      }
      for (const j of Object.values(state.customJobs || {})) {
        const src = (j.hsId && state.found && state.found[j.hsId]) || { title: j.role, location: j.location || j.mode, mode: j.mode, description: j.desc || "", quals: j.quals || [], closes: j.closes, pay: j.pay, applyType: j.applyType };
        const sc = H.scoreJob(src, state);
        Object.assign(j, { score: sc.score, tier: sc.score >= 75 ? 1 : sc.score >= 55 ? 2 : 3, note: sc.flags.join(" · "), miles: sc.miles }); n++;
      }
      return n;
    },
    // Your location settings, with defaults filled in.
    locPrefs(state) {
      const l = (state && state.settings && state.settings.loc) || {};
      return { place: l.place || "", radius: l.radius == null ? 50 : +l.radius, remote: l.remote || "include", hideFar: !!l.hideFar };
    },
    // How a job's location fits: points for the score, a reason or a flag, and the distance in miles.
    locFit(f, state) {
      const G = root.JPS_GEO, pref = H.locPrefs(state), p = (state && state.profile) || {};
      const text = [f.location, f.mode, f.glance].filter(Boolean).join(" · ");
      const low = text.toLowerCase();
      const remote = /\bremote\b|work from home|\bwfh\b/.test(low) && !/not remote|no remote/.test(low);
      const out = { points: 0, why: "", flag: "", miles: null, remote, outside: false };
      if (remote && pref.remote === "exclude") { out.points = -25; out.flag = "remote (you chose no remote jobs)"; out.outside = true; return out; }
      if (remote) { out.points = 8; out.why = "remote"; return out; }
      const home = G && G.home(state);
      const spots = G ? G.places(text) : [];
      if (home && spots.length) {
        const d = Math.min(...spots.map((c) => G.miles(home, c)));
        out.miles = d;
        if (pref.remote === "only") { out.points = -25; out.flag = "not remote (you chose remote only)"; out.outside = true; }
        else if (!pref.radius) { if (d <= 50) { out.points = 10; out.why = d <= 5 ? "in your area" : d + " mi away"; } }
        else if (d <= pref.radius) { out.points = d <= pref.radius / 2 ? 12 : 8; out.why = d <= 5 ? "in your area" : d + " mi away"; }
        else { out.points = -20; out.flag = "~" + d + " mi away (outside your " + pref.radius + "-mi radius)"; out.outside = true; }
        return out;
      }
      if (pref.remote === "only" && text) { out.points = -25; out.flag = "not remote (you chose remote only)"; out.outside = true; return out; }
      // no city we recognize: fall back to matching the state
      const ab = (home && home.st) || (G ? G.stateAbbr(p.state_abbr || p.state) : "");
      const stName = G && ab ? G.STATES[ab].toLowerCase() : "";
      if (ab && (new RegExp("\\b" + ab + "\\b").test(text) || (stName && low.includes(stName)))) { out.points = 6; out.why = "in your state"; }
      return out;
    },
    parseDeadline(text) {
      const m = String(text || "").match(/apply by\s+([A-Z][a-z]+\.? \d{1,2},? \d{4})/i);
      if (!m) return "";
      const d = new Date(m[1].replace(".", "") + " 12:00");
      return isNaN(d) ? "" : d.toISOString().slice(0, 10);
    },
    missingYou(state) {
      const out = [];
      for (const g of Object.values(SEED.PROFILE)) for (const [k, f] of Object.entries(g.fields))
        if (f.status === "you" && !String(state.profile[k] || "").trim()) out.push({ key: k, label: f.label, group: g.title });
      return out;
    },
    learnedList(state) {
      return Object.values(state.learned || {}).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    },
    learnId(toks, kind) {
      const k = kind + ":" + [...toks].sort().join(" ");
      let h = 0; for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0;
      return "L" + (h >>> 0).toString(36);
    },
    setupStatus(state) {
      const miss = H.missingYou(state).map((m) => m.key);
      return {
        resume: !!state.setupDone && !!(state.files.resume_main || state.resumeText),
        jobs: H.total(state) > 0,
        eligibility: !["work_auth", "sponsorship", "citizenship", "relocate", "start_date", "end_date", "pay"].some((k) => miss.includes(k)),
        eeo: !["gender", "hispanic", "race", "veteran", "disability"].some((k) => miss.includes(k)),
        references: !["ref1", "ref2", "ref3"].some((k) => miss.includes(k)),
        answers: Object.values(state.answers).filter((a) => String(a.long || a.short || "").trim()).length > 0 && Object.values(state.answers).every((a) => a.approved || !String(a.long || a.short || "").trim()),
        apikey: !!state.settings.apiKey
      };
    }
  };

  root.JPS_STORE = Store;
  root.JPS_H = H;
})(typeof self !== "undefined" ? self : globalThis);
