/* JobPilot service worker: holds no state of its own; it answers the page script,
 * calls your AI provider with your key, and hands over the resume files. */
importScripts("data/seed.js", "data/us-cities.js", "lib/geo.js", "lib/store.js", "lib/ai.js");
const SEED = self.JPS_SEED, Store = self.JPS_STORE, H = self.JPS_H, AI = self.JPS_AI;

chrome.runtime.onInstalled.addListener(async (d) => {
  if (d.reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#setup") });
});

function b64FromBuffer(buf) {
  const bytes = new Uint8Array(buf); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function mainResume() { return (await Store.getFile("resume_main")) || null; }

async function context() {
  const s = await Store.load();
  const j = H.job(s, s.activeJobId);
  const answerMeta = {};
  for (const [k, a] of Object.entries(SEED.ANSWERS)) answerMeta[k] = { match: a.match };
  const answers = {};
  for (const [k, a] of Object.entries(s.answers)) answers[k] = { short: a.short, long: a.long, approved: a.approved };
  return {
    profile: s.profile,
    answers, answerMeta,
    coverLetter: s.coverLetter,
    learned: H.learnedList(s).filter((e) => e.enabled !== false).map((e) => ({ id: e.id, q: e.q, toks: e.toks, kind: e.kind, a: e.a, employer: e.employer, neg: e.neg, override: !!e.override })),
    skills: (j && s.skills[j.track]) || s.skills.main || Object.values(s.skills || {})[0] || [],
    job: j ? { id: j.id, n: j.n, employer: j.employer, role: j.role, roleShort: H.roleShort(j.role), track: j.track, mode: j.mode } : null,
    hasKey: !!s.settings.apiKey,
    autoAI: s.settings.autoAI !== false
  };
}

const stem = (w) => (w.length > 5 && w.endsWith("ing") && !w.endsWith("thing") ? w.slice(0, -3) : w.length > 4 && w.endsWith("ed") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
function similar(a, b) {
  const A = new Set((a || []).map(stem)), B = new Set((b || []).map(stem)); let i = 0;
  for (const x of A) if (B.has(x)) i++;
  const u = A.size + B.size - i; if (!u) return 0;
  return Math.max(i / u, Math.min(A.size, B.size) >= 2 ? i / Math.min(A.size, B.size) * 0.9 : 0);
}

// Save answers captured from a page. Newest answer to the same question wins.
async function learn(msg) {
  const out = { added: 0, updated: 0, profile: 0 };
  const now = new Date().toISOString();
  await Store.update((s) => {
    s.learned = s.learned || {}; s.learnedProfile = s.learnedProfile || {};
    for (const id of msg.used || []) if (s.learned[id]) { s.learned[id].uses = (s.learned[id].uses || 0) + 1; s.learned[id].lastUsed = now; }
    for (const e of msg.entries || []) {
      if (e.profile && e.profile.key && !String(s.profile[e.profile.key] || "").trim()) {
        s.profile[e.profile.key] = e.profile.value;
        s.learnedProfile[e.profile.key] = { from: msg.employer || "", at: now };
        out.profile++;
      }
      if (!e.bankable || !e.toks || !e.toks.length) continue;
      // same question asked with slightly different words? update that entry instead of adding a twin
      let hit = Object.values(s.learned).find((x) => x.kind === e.kind && !!x.override === !!e.override && !!x.neg === !!e.neg && similar(x.toks, e.toks) >= 0.85);
      if (!hit) {
        const id = H.learnId(e.toks, e.kind + (e.override ? ":fix" : "") + (e.neg ? ":not" : ""));
        s.learned[id] = { id, q: e.q, toks: e.toks, kind: e.kind, a: e.a, essay: !!e.essay, source: e.source, employer: msg.employer || "", override: !!e.override, neg: !!e.neg,
          seen: 1, uses: 0, enabled: true, created: now, updated: now, lastUrl: msg.url };
        out.added++;
      } else {
        const same = JSON.stringify(hit.a) === JSON.stringify(e.a);
        if (!same) { hit.a = e.a; hit.source = e.source; hit.updated = now; hit.employer = msg.employer || hit.employer; out.updated++; }
        if (hit.lastUrl !== msg.url) hit.seen = (hit.seen || 1) + 1;
        hit.lastUrl = msg.url;
      }
    }
  });
  return out;
}

// ---------------------------------------------------------------- Handshake jobs
function mergeFound(old, f) {
  const out = { ...(old || {}) };
  for (const [k, v] of Object.entries(f)) if (v && (Array.isArray(v) ? v.length : String(v).trim())) out[k] = v;   // keep richer data
  return out;
}

function queueJob(s, f, score) {
  s.customJobs = s.customJobs || {};
  const existing = H.inQueue(s, f);
  if (existing) return { dup: existing.n };
  const n = H.jobs(s).reduce((m, j) => Math.max(m, j.n || 0), 0) + 1;
  const id = "h" + (f.hsId || Date.now());
  const sc = score || H.scoreJob(f, s);
  s.customJobs[id] = {
    id, n, day: 8, rank: n, tier: sc.score >= 75 ? 1 : sc.score >= 55 ? 2 : 3,
    employerKey: null, employer: f.employer || "Unknown employer", role: f.title, mode: f.mode || f.location || "",
    closes: f.closes || "", track: f.track || H.guessTrack(f, s), url: f.url, handshake: f.hsId ? f.url : "", portal: f.hsId ? "Handshake" : (f.portal || "Employer's site"),
    applyType: f.applyType || "", hsId: f.hsId || "", pay: f.pay || "", score: sc.score, miles: sc.miles, location: f.location || "",
    desc: String(f.description || "").slice(0, 1500), quals: f.quals || [],
    note: sc.flags.length ? sc.flags.join(" · ") : "", docs: f.applyType === "handshake" ? "Resume (and any documents Handshake asks for)" : "Check the employer's posting",
    added: new Date().toISOString()
  };
  s.tracker[id] = s.tracker[id] || { status: "queued" };
  if (!s.activeJobId || !H.job(s, s.activeJobId)) s.activeJobId = id;
  return { queued: true, n };
}

async function hsImport(msg) {
  const out = { added: 0, updated: 0, dupes: 0 };
  await Store.update((s) => {
    s.found = s.found || {};
    for (const raw of msg.jobs || []) {
      if (!raw || !raw.hsId || !raw.title) continue;
      const old = s.found[raw.hsId];
      if (msg.passive && !old) {
        // a job you only opened: remember it quietly, marked as viewed
        raw.viewed = true;
      }
      const f = mergeFound(old, raw);
      f.closes = f.closes || H.parseDeadline(f.deadlineText);
      const sc = H.scoreJob(f, s);
      Object.assign(f, { score: sc.score, why: sc.why, flags: sc.flags, miles: sc.miles, track: H.guessTrack(f, s), seenAt: new Date().toISOString() });
      if (!old) { f.firstSeen = f.seenAt; f.status = "new"; out.added++; } else out.updated++;
      if (msg.passive && !old) out.added--, out.viewed = (out.viewed || 0) + 1;
      if (!msg.passive && old && old.viewed) delete f.viewed;             // you saved it on purpose now
      const q = H.inQueue(s, f);
      if (q) { f.status = "queued"; f.queuedAs = q.n; out.dupes++; out.dup = q.n; }
      if (msg.queue && !q) {
        const r = queueJob(s, f, sc);
        if (r.queued) { f.status = "queued"; f.queuedAs = r.n; delete f.viewed; out.queued = true; out.queuedN = r.n; }
      }
      // keep a queued Handshake job's deadline and details current
      if (q && q.hsId === f.hsId && s.customJobs[q.id]) Object.assign(s.customJobs[q.id], { closes: f.closes || s.customJobs[q.id].closes, pay: f.pay || s.customJobs[q.id].pay });
      s.found[raw.hsId] = f;
    }
  });
  return out;
}

async function captureTab(tabId) {
  if (!tabId) return null;
  try {
    const r = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => (window.__JPS && window.__JPS.capture ? window.__JPS.capture("submitted") : null) });
    return r.map((x) => x.result).filter(Boolean);
  } catch (e) { return null; }
}

async function markSubmitted(conf, url, tabId) {
  await captureTab(tabId);   // learn this page's answers while this job is still the active one
  let out = {};
  await Store.update((s) => {
    const id = s.activeJobId;
    if (!id || !H.job(s, id)) { out = { ok: false, error: "Pick the job you applied to in the JobPilot popup first." }; return; }
    const today = H.todayISO();
    const prev = s.tracker[id] || {};
    s.tracker[id] = { ...prev, status: "submitted", applied: today, conf: conf || prev.conf || "", followUp: H.addDays(today, SEED.SPRINT.followUpDays), url: url || prev.url, updated: new Date().toISOString() };
    const j = H.job(s, id);
    out = { ok: true, n: j ? j.n : "?", followUp: H.fmtDate(s.tracker[id].followUp) };
    const next = H.jobs(s).find((x) => !H.done(x.t.status) && x.id !== id);
    if (next) s.activeJobId = next.id;
  });
  return out;
}

async function injectAndRun(tabId, opts) {
  await chrome.scripting.insertCSS({ target: { tabId, allFrames: true }, files: ["content/panel.css"] }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content/fill.js"] });
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (o) => (window.__JPS ? window.__JPS.run(o) : null),
    args: [opts || {}]
  });
  return results.map((r) => r.result).filter((r) => r && (r.total || r.error));
}

async function aiDraftTab(tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => (window.__JPS && window.__JPS.last ? window.__JPS.aiDraft(false) : null) });
  return results.map((r) => r.result).filter(Boolean);
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    try {
      switch (msg.type) {
        case "context": return reply(await context());
        case "file": {
          const f = await Store.getFile(msg.kind);
          if (f) return reply(f);
          if (msg.kind.startsWith("resume_")) return reply(await mainResume());
          return reply(null);
        }
        case "ai.draft": {
          const s = await Store.load();
          const j = H.job(s, s.activeJobId);
          const ctxJob = j ? { ...j, role: j.role } : null;
          AI.useState(s);
          const text = await AI.draftAnswer(s.settings, { question: msg.question, limit: msg.limit, job: ctxJob, jobText: msg.jobText, starter: msg.starter, examples: AI.examplesFrom(s) });
          return reply({ text });
        }
        case "markSubmitted": return reply(await markSubmitted(msg.conf, msg.url, msg.tabId || (sender.tab && sender.tab.id)));
        case "learn": return reply(await learn(msg));
        case "hs.import": return reply(await hsImport(msg));
        case "addJob": {
          let r = {};
          await Store.update((s) => {
            const j = msg.job || {};
            const f = { title: String(j.title || "").trim(), employer: String(j.employer || "").trim(), url: String(j.url || "").trim(), closes: j.closes || "", mode: j.mode || "", location: String(j.location || j.mode || "").trim(), description: j.description || "", portal: "Employer's site" };
            if (!f.title || !f.employer) { r = { error: "Add a job title and an employer." }; return; }
            r = queueJob(s, f);
          });
          return reply(r);
        }
        case "hs.queue": {
          let r = {};
          await Store.update((s) => { const f = s.found[msg.hsId]; if (!f) return; r = queueJob(s, f); if (r.queued) { f.status = "queued"; f.queuedAs = r.n; } else if (r.dup) { f.status = "queued"; f.queuedAs = r.dup; } });
          return reply(r);
        }
        case "hs.pageJobs": {
          // popup asks the Handshake tab for the jobs it shows
          const res = await chrome.scripting.executeScript({ target: { tabId: msg.tabId }, func: () => {
            if (!window.__JPS_HS) return null;
            const list = window.__JPS_HS.cards(); const d = window.__JPS_HS.parseDetail();
            if (d) { const i = list.findIndex((x) => x.hsId === d.hsId); if (i >= 0) list[i] = { ...list[i], ...d }; else list.push(d); }
            return { list, current: d ? d.hsId : null };
          } });
          const page = res[0] && res[0].result;
          if (!page) return reply({ error: "Reload this Handshake tab once so JobPilot can read it." });
          const r = await hsImport({ jobs: page.list, queue: false });
          let q = {};
          if (msg.queueCurrent && page.current) q = await hsImport({ jobs: page.list.filter((j) => j.hsId === page.current), queue: true });
          return reply({ ...r, count: page.list.length, queuedN: q.queuedN, dupCurrent: q.dup });
        }
        case "hs.fit": {
          const s = await Store.load(); const f = s.found[msg.hsId];
          if (!f) return reply({ error: "Job not found" });
          AI.useState(s);
          const trackIds = Object.keys(s.tracks || { main: {} });
          const text = await AI.call(s.settings, `Rate how well this job fits ${H.fullName(s)} for an application this week, using only the FACTS (their resume). Resume versions they have: ${trackIds.map((t) => t + " = " + H.trackLabel(s, t)).join("; ")}.
Where they want to work: ${(() => { const pr = H.locPrefs(s), home = self.JPS_GEO.label(self.JPS_GEO.home(s)) || "not set"; return pr.remote === "only" ? "remote jobs only" : home + (pr.radius ? " within " + pr.radius + " miles" : ", anywhere") + (pr.remote === "exclude" ? ", no remote jobs" : ", remote is fine"); })()}.
Reply in exactly this format:
FIT: <0-10>
TRACK: <${trackIds.join("|")}>
WHY: <one sentence>
RISKS: <one sentence on eligibility or requirement gaps, or "none">

JOB: ${f.title} at ${f.employer}. ${f.type || ""} ${f.pay || ""} ${f.location || f.mode || ""}
At a glance: ${f.glance || ""}
Qualifications listed: ${(f.quals || []).join(", ")}
Description: ${(f.description || "(not captured yet — open the job on Handshake once)").slice(0, 3500)}`, { maxTokens: 300 });
          const fit = { score: +((text.match(/FIT:\s*(\d+)/) || [])[1] || 0), track: (text.match(new RegExp("TRACK:\\s*(" + trackIds.join("|") + ")", "i")) || [])[1], why: (text.match(/WHY:\s*(.+)/) || [])[1] || "", risks: (text.match(/RISKS:\s*(.+)/) || [])[1] || "" };
          await Store.update((st) => { if (st.found[msg.hsId]) { st.found[msg.hsId].ai = fit; if (fit.track) st.found[msg.hsId].track = fit.track.toLowerCase(); } });
          return reply(fit);
        }
        case "fillTab": return reply({ results: await injectAndRun(msg.tabId, msg.opts) });
        case "aiTab": return reply({ results: await aiDraftTab(msg.tabId) });
        case "openDashboard": chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html" + (msg.hash || "")) }); return reply({ ok: true });
        default: return reply({ error: "unknown message" });
      }
    } catch (e) {
      reply({ error: e.message || String(e) });
    }
  })();
  return true;
});

chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  if (cmd === "fill-page") injectAndRun(tab.id, {}).catch(() => {});
});
