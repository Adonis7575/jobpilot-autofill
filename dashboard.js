const SEED = window.JPS_SEED, Store = window.JPS_STORE, H = window.JPS_H, AI = window.JPS_AI, RESUME = window.JPS_RESUME, GEO = window.JPS_GEO;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const isExt = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id;

let S;
let view = (location.hash || "#today").slice(1);
let qFilter = "open";
let previewJob = null;
const outputs = {};

function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 1800); }
let saveTimer;
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(async () => { await Store.save(S); renderRail(); }, 250); }
async function saveNow() { await Store.save(S); renderRail(); }
function go(v) { view = v; history.replaceState(null, "", "#" + v); render(); window.scrollTo(0, 0); }

// ------------------------------------------------------------------ helpers
const jobs = () => H.jobs(S);
const today = () => H.todayISO();
function setStatus(id, status) {
  const t = { ...(S.tracker[id] || {}) };
  t.status = status;
  if (status === "submitted" && !t.applied) { t.applied = today(); t.followUp = H.addDays(t.applied, SEED.SPRINT.followUpDays); }
  t.updated = new Date().toISOString();
  S.tracker[id] = t;
}
function statusSelect(j) {
  return `<select class="status st-${j.t.status}" data-tk="status" data-id="${j.id}">${Object.entries(H.STATUS).map(([k, v]) => `<option value="${k}" ${k === j.t.status ? "selected" : ""}>${v}</option>`).join("")}</select>`;
}
function closesChip(j) {
  if (!j.closes) return `<span class="chip">no deadline listed</span>`;
  const left = H.daysLeft(j.closes);
  const hot = left <= 3 && !H.done(j.t.status);
  return `<span class="chip ${hot ? "hot" : ""}">closes ${H.fmtDate(j.closes)}${left < 0 ? " · past" : left === 0 ? " · today" : " · " + left + "d"}</span>`;
}
function counts() {
  const all = jobs();
  const sent = all.filter((j) => ["submitted", "interview", "rejected", "offer"].includes(j.t.status));
  return {
    all, sent: sent.length,
    todayCount: all.filter((j) => j.t.applied === today()).length,
    followDue: sent.filter((j) => j.t.followUp && j.t.followUp <= today() && j.t.status === "submitted"),
    closing: all.filter((j) => j.closes && !H.done(j.t.status) && H.daysLeft(j.closes) <= 3 && H.daysLeft(j.closes) >= 0),
    missing: H.missingYou(S)
  };
}

// ------------------------------------------------------------------ rail
function renderRail() {
  const c = counts();
  $("#railstats").innerHTML = `
    <div class="big">${c.sent}<small> / ${H.total(S)} sent</small></div>
    <div class="meter"><i style="width:${H.total(S) ? (c.sent / H.total(S)) * 100 : 0}%"></i></div>
    <div class="muted" style="font-size:11px">${c.todayCount}/${S.settings.perDay || 5} today · goal ${S.settings.perDay || 5} a day</div>`;
  const badge = (v, n, red) => { const a = $(`nav a[data-v="${v}"]`); if (!a) return; a.querySelector(".n") && a.querySelector(".n").remove(); if (n) a.insertAdjacentHTML("beforeend", `<span class="n ${red ? "red" : ""}">${n}</span>`); };
  badge("profile", c.missing.length, true);
  badge("tracker", c.followDue.length, false);
  badge("answers", Object.values(S.answers).filter((a) => !a.approved && String(a.long || a.short || "").trim()).length, false);
  badge("learned", Object.keys(S.learned || {}).length, false);
  const allLink = $('nav a[data-v="queue"]'); if (allLink && allLink.firstChild) allLink.firstChild.textContent = "Queue (" + H.total(S) + ")";
  const setupLink = $('nav a[data-v="setup"]'); if (setupLink) setupLink.classList.toggle("todo", !S.setupDone);
  const who = $("#who"); if (who) who.textContent = S.profile.first_name ? "for " + S.profile.first_name : "job search";
  badge("found", Object.values(S.found || {}).filter((f) => f.status === "new" && !f.viewed).length, false);
}

// ------------------------------------------------------------------ job card
function jobCard(j) {
  const e = H.emp(j);
  const active = S.activeJobId === j.id;
  return `<div class="card ${active ? "active" : ""} ${H.done(j.t.status) ? "done" : ""}">
    <div class="job">
      <div class="num ${(j.score || 0) >= 75 ? "t1" : ""}">${j.n}</div>
      <div>
        <div class="emp">${esc(j.employer)}</div>
        <div class="role">${esc(j.role)}</div>
        <div class="chips">
          ${j.score != null ? `<span class="chip ${j.score >= 75 ? "t1" : ""}">fit ${j.score}</span>` : ""}
          <span class="chip">${esc(H.trackLabel(S, j.track))}</span>
          ${j.mode ? `<span class="chip">${esc(j.mode)}</span>` : ""}
          ${j.miles != null ? `<span class="chip">${j.miles} mi away</span>` : ""}
          ${closesChip(j)}
          ${j.hsId ? `<span class="chip">Handshake</span>` : ""}
          ${active ? '<span class="chip t1">active in autofill</span>' : ""}
        </div>
        <div class="note">${esc(e.portal)} · ${esc(e.account)} · ${esc(e.docs)}${j.note ? "<br>⚑ " + esc(j.note) : ""}</div>
        <div class="tline">
          <input data-tk="conf" data-id="${j.id}" placeholder="Confirmation #" value="${esc(j.t.conf)}">
          <input data-tk="notes" data-id="${j.id}" placeholder="Notes (e.g. requires enrollment)" value="${esc(j.t.notes)}">
        </div>
      </div>
      <div class="acts">
        <button class="gold" data-act="start" data-id="${j.id}">${j.url ? "Start → open posting" : "Make active"}</button>
        ${j.hsId && j.handshake && j.handshake !== j.url ? `<button data-act="hs" data-id="${j.id}">Open on Handshake</button>` : ""}
        <button class="ghost small" data-act="rmjob" data-id="${j.id}">Remove</button>
        ${statusSelect(j)}
        ${j.t.status !== "submitted" ? `<button class="green" data-act="submitted" data-id="${j.id}">Mark submitted</button>` : `<span class="muted" style="font-size:11px">Sent ${H.fmtDate(j.t.applied)} · follow up ${H.fmtDate(j.t.followUp)}</span>`}
      </div>
    </div>
  </div>`;
}

// ------------------------------------------------------------------ views
function setupCard() {
  const st = H.setupStatus(S);
  const done = SEED.SETUP.filter((x) => st[x.id]).length;
  if (done === SEED.SETUP.length) return "";
  const target = { resume: "setup", eligibility: "profile", eeo: "profile", references: "profile", answers: "answers", apikey: "settings", jobs: "today" };
  return `<div class="group"><div class="row"><h3>Getting started</h3><span class="spacer"></span><span class="pill">${done}/${SEED.SETUP.length} done</span></div>
    <ul class="setup">${SEED.SETUP.map((x) => `<li><span class="ck ${st[x.id] ? "ok" : ""}">${st[x.id] ? "✓" : ""}</span><span>${esc(x.label)} <a data-go="${target[x.id]}">${esc(x.hint)}</a></span></li>`).join("")}</ul>
    <p class="muted" style="margin:10px 0 0;font-size:11.5px">You can start applying before this is finished. Anything missing is left blank and flagged red on the form.</p></div>`;
}

function viewToday() {
  const c = counts(), all = c.all, goal = S.settings.perDay || 5;
  const open = all.filter((j) => !H.done(j.t.status))
    .sort((a, b) => (a.closes ? H.daysLeft(a.closes) : 999) - (b.closes ? H.daysLeft(b.closes) : 999) || (b.score || 0) - (a.score || 0));
  const name = S.profile.preferred_name || S.profile.first_name;
  return `
    <h1>${name ? "Hi " + esc(name) : "Today"} <em>·</em> ${new Date().toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</h1>
    <p class="sub">${c.todayCount >= goal ? "Today's goal is done." : `${goal - c.todayCount} more to hit today's goal of ${goal}.`} Soonest deadlines first, then best fit.</p>
    <div class="kpis">
      <div class="kpi"><b>${c.sent}<span style="font-size:14px;color:var(--mute)">/${H.total(S)}</span></b><span>sent</span></div>
      <div class="kpi ${c.todayCount >= goal ? "good" : ""}"><b>${c.todayCount}<span style="font-size:14px;color:var(--mute)">/${goal}</span></b><span>sent today</span></div>
      <div class="kpi ${c.closing.length ? "warn" : ""}"><b>${c.closing.length}</b><span>close within 3 days</span></div>
      <div class="kpi"><b>${c.followDue.length}</b><span>follow-ups due</span></div>
    </div>
    ${setupCard()}
    ${c.closing.length ? `<div class="banner"><b>DEADLINES</b> · ${c.closing.map((j) => `#${j.n} ${esc(j.employer)} closes ${H.fmtDate(j.closes)}`).join(" · ")}. Do these first.</div>` : ""}
    <div class="dayhead"><h2>Up next</h2><span>${open.length} open</span></div>
    ${open.length ? open.slice(0, 12).map(jobCard).join("") + (open.length > 12 ? `<p class="muted">${open.length - 12} more on the <a data-go="queue">Queue</a> tab.</p>` : "")
      : `<div class="group"><p style="margin:0 0 6px"><b>Your queue is empty.</b></p><p class="muted" style="margin:0">Search Indeed, LinkedIn or Handshake from the <a data-go="found">Find jobs</a> tab, or paste any job below.</p></div>`}
    ${addJobForm()}
    <div class="banner"><b>HOW EACH ONE GOES (~15 MIN)</b><br>Start → sign in or create the account yourself → click the extension icon → <b>Fill this page</b> (Alt+Shift+F) → fix anything yellow or red → optional <b>✦ AI-tailor answers</b> → read every blue answer → you click Submit → <b>I submitted it</b>. On multi-page forms like Workday, fill again on each page.</div>`;
}

function addJobForm() {
  return `<div class="group" id="addjob"><h3>Add a job</h3>
    <div class="grid2">
      <div class="field"><label for="aj-title">Job title</label><input id="aj-title" placeholder="e.g. Marketing Coordinator"></div>
      <div class="field"><label for="aj-emp">Employer</label><input id="aj-emp" placeholder="e.g. Acme Co."></div>
      <div class="field"><label for="aj-url">Link to the posting or application</label><input id="aj-url" placeholder="https://…"></div>
      <div class="field"><label for="aj-loc">Location (optional)</label><input id="aj-loc" placeholder="e.g. Denver, CO or Remote"></div>
      <div class="field"><label for="aj-closes">Deadline (optional)</label><input id="aj-closes" type="date"></div>
    </div>
    <div class="row"><button class="gold" data-act="addjob">Add to queue</button><span class="muted" style="font-size:11.5px">On Handshake, the JobPilot bar's <b>＋ Queue this job</b> does this in one click.</span></div></div>`;
}

function viewQueue() {
  const all = jobs();
  const f = { open: (j) => !H.done(j.t.status), done: (j) => H.done(j.t.status), hi: (j) => (j.score || 0) >= 75, all: () => true }[qFilter];
  const list = all.filter(f);
  return `<h1>Queue <em>·</em> ${H.total(S)}</h1>
    <p class="sub">Every job you've added, from Handshake or by link.</p>
    <div class="row filters">${[["open", "Open"], ["done", "Done"], ["hi", "High fit"], ["all", "All"]].map(([k, l]) => `<button class="small ${qFilter === k ? "on" : ""}" data-qf="${k}">${l}</button>`).join("")}</div>
    ${list.length ? `<div style="overflow-x:auto"><table><thead><tr><th>#</th><th>Employer</th><th>Role</th><th>Resume</th><th>Fit</th><th>Closes</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map((j) => `<tr><td>${j.n}</td><td>${esc(j.employer)}</td><td>${esc(j.role)}</td><td><span class="chip">${esc(H.trackLabel(S, j.track))}</span></td><td>${j.score ?? "–"}</td><td>${closesChip(j)}</td><td>${statusSelect(j)}</td><td><button class="small" data-act="start" data-id="${j.id}">Start</button></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="group"><p class="muted" style="margin:0">Nothing here yet. Add jobs from the <a data-go="found">Find jobs</a> tab or the <a data-go="today">Today</a> tab.</p></div>`}`;
}

function viewTracker() {
  const all = jobs();
  const c = counts();
  const touched = all.filter((j) => j.t.status !== "queued");
  const by = {};
  all.forEach((j) => (by[j.t.status] = (by[j.t.status] || 0) + 1));
  return `<h1>Tracker</h1>
    <p class="sub">Employer, date applied, portal, confirmation number, status and a follow-up date 7 days later.</p>
    <div class="row">${Object.entries(by).map(([k, n]) => `<span class="pill">${esc(H.STATUS[k] || k)} ${n}</span>`).join("")}<span class="spacer"></span>
      <button data-act="csv">Export CSV</button></div>
    ${c.followDue.length ? `<h2>Follow-ups due</h2>${c.followDue.map((j) => `<div class="card"><div class="row"><b>#${j.n} ${esc(j.employer)}</b><span class="muted">${esc(j.role)}</span><span class="spacer"></span><span class="muted">sent ${H.fmtDate(j.t.applied)}</span><button class="small" data-act="followed" data-id="${j.id}">Followed up</button></div></div>`).join("")}` : ""}
    <h2>Applications (${touched.length})</h2>
    ${touched.length ? `<table><thead><tr><th>#</th><th>Employer</th><th>Role</th><th>Applied</th><th>Portal</th><th>Confirmation</th><th>Status</th><th>Follow up</th></tr></thead><tbody>
      ${touched.map((j) => `<tr><td>${j.n}</td><td>${esc(j.employer)}</td><td>${esc(j.role)}</td><td>${H.fmtDate(j.t.applied) || "—"}</td><td>${esc(H.emp(j).portal)}</td>
      <td><input data-tk="conf" data-id="${j.id}" value="${esc(j.t.conf)}" style="min-width:110px"></td><td>${statusSelect(j)}</td><td>${H.fmtDate(j.t.followUp) || "—"}</td></tr>`).join("")}
    </tbody></table>` : `<p class="muted">Nothing yet. Add a job on the Today tab and apply.</p>`}`;
}

function viewProfile() {
  const field = (k, f) => {
    const v = S.profile[k] || "";
    const need = f.status === "you" && !String(v).trim();
    const lab = `<label for="pf-${k}">${esc(f.label)}${f.status === "you" ? '<span class="you">' + (need ? "only you · blank until set" : "set by you") + "</span>" : ""}</label>`;
    let input;
    if (f.options) input = `<select id="pf-${k}" data-pf="${k}" class="${need ? "need" : ""}"><option value="">— choose —</option>${f.options.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}${v && !f.options.includes(v) ? `<option selected>${esc(v)}</option>` : ""}</select>`;
    else if (/^ref/.test(k)) input = `<textarea id="pf-${k}" data-pf="${k}" class="${need ? "need" : ""}" style="min-height:60px;font:13px var(--mono)">${esc(v)}</textarea>`;
    else input = `<input id="pf-${k}" data-pf="${k}" class="${need ? "need" : ""}" value="${esc(v)}">`;
    return `<div class="field">${lab}${input}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ""}</div>`;
  };
  return `<h1>Profile</h1>
    <p class="sub">What the autofill types. Red fields are yours alone; until you set them, forms leave those questions blank and flag them.</p>
    ${Object.values(SEED.PROFILE).map((g) => `<div class="group"><h3>${esc(g.title)}</h3><div class="grid2">${Object.entries(g.fields).map(([k, f]) => field(k, f)).join("")}</div></div>`).join("")}
    <div class="group"><h3>Skills</h3><p class="muted" style="margin-top:0">Used when a form asks for a skills list, and for fit scores. Comma separated.</p>
      ${Object.keys(S.tracks || { main: {} }).map((t) => `<div class="field"><label>${esc(H.trackLabel(S, t))}</label><textarea data-skill="${t}" style="min-height:58px;font:12.5px var(--mono)">${esc((S.skills[t] || []).join(", "))}</textarea></div>`).join("")}
      <div class="field"><label>What you're looking for (job-title words used for fit scores)</label><input data-kw value="${esc((S.keywords || []).join(", "))}" placeholder="e.g. marketing, social media, brand"></div>
    </div>
    <div class="group"><h3>Work history</h3>
      <p class="muted" style="margin-top:0">Read from your resume. Fix, add, remove or reorder roles here, most recent first. AI-written answers use this list.</p>
      ${(S.experience || []).length ? "" : `<p class="muted">No roles yet. Add them below, or <a data-go="setup">upload your resume</a>.</p>`}
      ${(S.experience || []).map(expCard).join("")}
      <button class="small" data-act="exp-add">＋ Add a role</button>
      <p class="muted" style="font-size:11.5px;margin:10px 0 0">Workday "My Experience" pages: the resume upload usually parses these in; check them on the page.</p>
    </div>`;
}

function expCard(x, i, all) {
  const inp = (k, label, ph) => `<div class="field"><label for="exp-${i}-${k}">${label}</label><input id="exp-${i}-${k}" data-exp="${i}" data-k="${k}" value="${esc(x[k] || "")}" placeholder="${ph}"></div>`;
  return `<div class="expcard">
    <div class="row" style="justify-content:space-between;margin-bottom:6px"><b>Role ${i + 1}${i === 0 ? ' <span class="muted" style="font-weight:400">· most recent</span>' : ""}</b>
      <span class="row" style="gap:6px">
        <button class="small ghost" data-act="exp-up" data-i="${i}" ${i === 0 ? "disabled" : ""} aria-label="Move role ${i + 1} up">↑</button>
        <button class="small ghost" data-act="exp-down" data-i="${i}" ${i === all.length - 1 ? "disabled" : ""} aria-label="Move role ${i + 1} down">↓</button>
        <button class="small ghost" data-act="exp-del" data-i="${i}">Remove</button></span></div>
    <div class="grid2">
      ${inp("title", "Job title", "e.g. Marketing Intern")}
      ${inp("company", "Employer", "e.g. Acme Co.")}
      ${inp("location", "Location", "e.g. Austin, TX")}
      <div class="grid2" style="gap:8px">${inp("start", "Start", "e.g. May 2024")}${inp("end", "End", "e.g. Present")}</div>
    </div>
    <div class="field"><label for="exp-${i}-summary">What you did</label><textarea id="exp-${i}-summary" data-exp="${i}" data-k="summary" style="min-height:58px" placeholder="One or two sentences, with real numbers if you have them">${esc(x.summary || "")}</textarea></div>
  </div>`;
}

// "Current or most recent role" on the profile follows role 1 of your work history,
// unless you've typed something different there yourself.
function syncCurrent(was) {
  const top = (S.experience || [])[0] || {}, p = S.profile;
  was = was || {};
  if (!p.current_title || p.current_title === was.title) p.current_title = top.title || "";
  if (!p.current_company || p.current_company === was.company) p.current_company = top.company || "";
}
const topRole = () => ({ ...((S.experience || [])[0] || {}) });

const SAMPLE_JOB = { id: "", n: "–", employer: "Example Co.", role: "Example Role", mode: "" };
function jobOptions(sel) {
  if (!jobs().length) return `<option value="">Example Co. · Example Role (add jobs to preview real ones)</option>`;
  return jobs().map((j) => `<option value="${j.id}" ${j.id === sel ? "selected" : ""}>#${j.n} ${esc(j.employer)} · ${esc(H.roleShort(j.role))}</option>`).join("");
}

function viewAnswers() {
  const pj = previewJob || S.activeJobId;
  const job = H.job(S, pj) || SAMPLE_JOB;
  const hasKey = !!S.settings.apiKey;
  const written = Object.values(S.answers).filter((a) => String(a.long || a.short || "").trim()).length;
  return `<h1>Answer bank</h1>
    <p class="sub">Starter answers built only from your resume. {company} and {role} are swapped in per job. The short version is used under ~1,150 characters, the long one above that. Blank ones are left open on forms.</p>
    ${written < Object.keys(SEED.ANSWERS).length ? `<div class="banner"><b>${written} OF ${Object.keys(SEED.ANSWERS).length} WRITTEN</b> · ${hasKey ? `<button class="small gold" data-act="ai-bank">✦ Write the missing ones from my resume</button>` : `Write them yourself below, or add an AI key in <a data-go="settings">Settings</a> and they'll be drafted from your resume.`}</div>` : ""}
    <div class="row" style="margin-bottom:12px"><label class="muted">Preview for</label><select data-preview style="max-width:420px">${jobOptions(pj)}</select>
      ${hasKey ? "" : '<span class="muted" style="font-size:11.5px">Add an API key in Settings to tailor with AI.</span>'}</div>
    ${Object.entries(SEED.ANSWERS).map(([k, meta]) => {
      const a = S.answers[k];
      const out = outputs["ans-" + k];
      return `<div class="group">
        <div class="row"><h3 style="margin:0">${esc(meta.title)}</h3><span class="spacer"></span>
          <label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" data-approve="${k}" ${a.approved ? "checked" : ""} style="width:auto"> <span class="pill ${a.approved ? "ok" : "no"}">${a.approved ? "approved" : "not reviewed"}</span></label></div>
        <div class="ans" style="margin-top:10px">
          ${["short", "long"].map((ver) => `<div><div class="row"><span class="muted" style="font-size:11px">${ver === "short" ? "SHORT · 600 max" : "LONG · 1,200 max"}</span><span class="spacer"></span>
            <button class="small" data-act="ai-tighten" data-k="${k}" data-ver="${ver}" ${hasKey ? "" : "disabled"}>✦ Tighten</button></div>
            <textarea data-ans="${k}" data-ver="${ver}" style="min-height:${ver === "short" ? 170 : 290}px">${esc(a[ver])}</textarea>
            <div class="cnt" data-cnt="${k}-${ver}"></div></div>`).join("")}
        </div>
        <div class="row" style="margin-top:8px"><button class="small" data-act="ans-preview" data-k="${k}">Preview for ${esc(job.employer)}</button>
          <button class="small gold" data-act="ans-ai" data-k="${k}" ${hasKey ? "" : "disabled"}>✦ Tailor for this job</button>
          ${out ? `<span class="spacer"></span><button class="small" data-act="copy" data-src="ans-${k}">Copy</button><button class="small" data-act="use-out" data-k="${k}">Save as long version</button>` : ""}</div>
        ${out ? `<div class="out" style="margin-top:8px">${esc(out)}</div><div class="cnt">${out.length} characters</div>` : ""}
      </div>`;
    }).join("")}`;
}

const DEFAULT_SEARCHES = [["Internships", "internship"], ["Entry level", "entry level"], ["New grad", "new grad"], ["Remote", "remote"]];
let foundFilter = "new";
function viewFound() {
  const all = Object.values(S.found || {});
  const groups = { new: (f) => f.status === "new" && !f.viewed, viewed: (f) => f.status === "new" && f.viewed, queued: (f) => f.status === "queued", dismissed: (f) => f.status === "dismissed" };
  const pref = H.locPrefs(S);
  const far = (f) => pref.hideFar && H.locFit(f, S).outside;
  const inGroup = all.filter(groups[foundFilter]);
  const list = inGroup.filter((f) => !far(f)).sort((a, b) => (b.score || 0) - (a.score || 0));
  const hidden = inGroup.length - list.length;
  const hasKey = !!S.settings.apiKey;
  const tone = (n) => (n >= 75 ? "ok" : n >= 55 ? "" : "no");
  const card = (f) => `<div class="card found">
    <div class="job">
      <div class="num score ${tone(f.score)}" title="Fit score">${f.score ?? "–"}</div>
      <div>
        <div class="emp">${esc(f.title)}</div>
        <div class="role">${esc(f.employer)}${f.location ? " · " + esc(f.location) : ""}</div>
        <div class="chips">
          ${f.miles != null ? `<span class="chip">${f.miles} mi away</span>` : ""}${f.pay ? `<span class="chip">${esc(f.pay)}</span>` : ""}${f.type ? `<span class="chip">${esc(f.type)}</span>` : ""}${f.mode ? `<span class="chip">${esc(f.mode)}</span>` : ""}
          ${f.closes ? closesChip({ closes: f.closes, t: { status: "queued" } }) : `<span class="chip">${f.source === "card" ? "open it once for the deadline" : "no deadline listed"}</span>`}
          ${Object.keys(S.tracks || {}).length > 1 ? `<span class="chip">${esc(H.trackLabel(S, f.track))}</span>` : ""}
          ${f.applyType === "handshake" ? '<span class="chip t1">apply on Handshake</span>' : ""}
        </div>
        ${f.why && f.why.length ? `<div class="note" style="color:#86efac">✓ ${f.why.map(esc).join(" · ")}</div>` : ""}
        ${f.flags && f.flags.length ? `<div class="note" style="color:#fbbf24">⚑ ${f.flags.map(esc).join(" · ")}</div>` : ""}
        ${f.quals && f.quals.length ? `<div class="note">Handshake lists: ${f.quals.map(esc).join(" · ")}</div>` : ""}
        ${f.ai ? `<div class="note" style="color:#c4b5fd">✦ AI fit ${f.ai.score}/10 · ${esc(f.ai.why)}${f.ai.risks && !/^none/i.test(f.ai.risks) ? " · Risk: " + esc(f.ai.risks) : ""}</div>` : ""}
      </div>
      <div class="acts">
        ${f.status === "queued" ? `<span class="pill ok">in queue as #${f.queuedAs}</span>` : `<button class="gold" data-act="hsq" data-id="${esc(f.hsId)}">Add to queue</button>`}
        <button data-act="hsopen" data-id="${esc(f.hsId)}">Open on Handshake</button>
        <button data-act="hsfit" data-id="${esc(f.hsId)}" ${hasKey ? "" : "disabled title='Add an API key in Settings'"}>✦ AI fit check</button>
        ${f.status === "dismissed" ? `<button class="ghost" data-act="hsrestore" data-id="${esc(f.hsId)}">Restore</button>` : f.status !== "queued" ? `<button class="ghost" data-act="hsdismiss" data-id="${esc(f.hsId)}">Not for me</button>` : ""}
      </div>
    </div></div>`;
  const n = (k) => all.filter(groups[k]).length;
  const searches = (S.searches || []).length ? S.searches : DEFAULT_SEARCHES;
  return `<h1>Find jobs</h1>
    <p class="sub">Set where you want to work, then search. Every job you save gets a fit score that counts the distance from you. On any job page, the JobPilot icon's <b>＋ Add this page to my queue</b> saves it.</p>
    ${locGroup(true)}
    <div class="group"><h3>Search</h3>
      <table class="searches"><tbody>${searches.map(([label, q]) => `<tr><td><b>${esc(label)}</b></td><td class="row" style="gap:6px;justify-content:flex-end">
        <button class="small" data-act="search" data-site="indeed" data-q="${esc(q)}">Indeed</button>
        <button class="small" data-act="search" data-site="linkedin" data-q="${esc(q)}">LinkedIn</button>
        <button class="small" data-act="search" data-site="handshake" data-q="${esc(q)}">Handshake</button></td></tr>`).join("")}</tbody></table>
      <div class="row" style="margin-top:8px"><input id="customq" placeholder="Search for any job title…" style="flex:1;min-width:180px">
        <button class="small" data-act="search" data-site="indeed" data-custom>Indeed</button><button class="small" data-act="search" data-site="linkedin" data-custom>LinkedIn</button><button class="small" data-act="search" data-site="handshake" data-custom>Handshake</button></div>
      <p class="muted" style="font-size:11.5px;margin:10px 0 0">${(S.searches || []).length ? "Searches picked from your resume. " : ""}Indeed and LinkedIn open already filtered to ${esc(searchWhere())}. Handshake (for students, log in first) doesn't take a location from a link, so set its Location filter on Handshake once; jobs you save there with <b>＋ Save page to Found</b> are still scored by distance here. JobPilot only reads pages you open yourself.</p></div>
    <div class="row filters" style="margin:6px 0 10px">${[["new", "Saved"], ["viewed", "Viewed"], ["queued", "In queue"], ["dismissed", "Not for me"]].map(([k, l]) => `<button class="small ${foundFilter === k ? "on" : ""}" data-ff="${k}">${l} (${n(k)})</button>`).join("")}</div>
    ${hidden ? `<p class="muted" style="font-size:12px">${hidden} job${hidden === 1 ? "" : "s"} outside your radius hidden. <a data-act="showfar">Show them</a></p>` : ""}
    ${list.length ? list.map(card).join("") : `<div class="group"><p class="muted" style="margin:0">${foundFilter === "new" ? "Nothing saved yet. Handshake jobs you save with ＋ Save page to Found show up here." : "Nothing here."}</p></div>`}`;
}

// ------------------------------------------------------------------ location and search radius
const RADII = [[5, "5 miles"], [10, "10 miles"], [25, "25 miles"], [50, "50 miles"], [100, "100 miles"], [250, "250 miles"], [0, "Anywhere in the U.S."]];
function searchWhere() {
  const pr = H.locPrefs(S), home = GEO.home(S);
  if (pr.remote === "only") return "remote jobs";
  if (!home) return pr.place ? pr.place : "the whole U.S. (set your location above)";
  return pr.radius ? `within ${pr.radius} miles of ${GEO.label(home)}` : `${GEO.label(home)}, any distance`;
}
function locGroup(onFound) {
  const pr = H.locPrefs(S), home = GEO.home(S), p = S.profile;
  const fromResume = p.city ? [p.city, p.state_abbr || p.state].filter(Boolean).join(", ") : "";
  const status = pr.place
    ? (home ? `<span style="color:#86efac">✓ ${esc(GEO.label(home))}</span>` : `<span style="color:#fbbf24">Couldn't find "${esc(pr.place)}". Use City, ST (for example Denver, CO), or a nearby larger city.</span>`)
    : home ? `Using the city on your resume: ${esc(GEO.label(home))}.` : `<span style="color:#fbbf24">Add a city so distances can be worked out.</span>`;
  return `<div class="group" id="locbox"><h3>Where you want to work</h3>
    <div class="grid2">
      <div class="field"><label for="loc-place">City</label><input id="loc-place" data-loc="place" value="${esc(pr.place)}" placeholder="${esc(fromResume || "City, ST")}" autocomplete="off">
        <div class="hint" id="loc-status">${status}</div></div>
      <div class="field"><label for="loc-radius">Search radius</label><select id="loc-radius" data-loc="radius">${RADII.map(([v, l]) => `<option value="${v}" ${v === pr.radius ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field"><label for="loc-remote">Remote jobs</label><select id="loc-remote" data-loc="remote">
        ${[["include", "Include remote jobs"], ["only", "Remote jobs only"], ["exclude", "No remote jobs"]].map(([v, l]) => `<option value="${v}" ${v === pr.remote ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      ${onFound ? `<div class="field"><label>&nbsp;</label><label class="row" style="gap:8px;cursor:pointer;font-weight:400"><input type="checkbox" data-loc="hideFar" ${pr.hideFar ? "checked" : ""} style="width:auto"> Hide saved jobs outside my radius</label></div>` : ""}
    </div>
    <p class="muted" style="font-size:11.5px;margin:0">Fit scores go up for jobs inside your radius and down for jobs outside it. Changing this re-scores every saved and queued job.</p></div>`;
}
function searchUrl(site, q) {
  const pr = H.locPrefs(S), home = GEO.home(S), where = home ? GEO.label(home) : "";
  const anywhere = !pr.radius || !where;
  if (site === "handshake") return "https://app.joinhandshake.com/job-search?query=" + encodeURIComponent(q);
  if (site === "indeed") {
    const r = [5, 10, 15, 25, 35, 50, 100].find((x) => x >= pr.radius) || 100;
    if (pr.remote === "only") return "https://www.indeed.com/jobs?q=" + encodeURIComponent(q) + "&l=Remote";
    return "https://www.indeed.com/jobs?q=" + encodeURIComponent(q) + "&l=" + encodeURIComponent(anywhere ? "United States" : where) + (anywhere ? "" : "&radius=" + r);
  }
  // LinkedIn
  const d = [5, 10, 25, 50, 100].find((x) => x >= pr.radius) || 100;
  if (pr.remote === "only") return "https://www.linkedin.com/jobs/search/?keywords=" + encodeURIComponent(q) + "&location=United%20States&f_WT=2";
  return "https://www.linkedin.com/jobs/search/?keywords=" + encodeURIComponent(q) + "&location=" + encodeURIComponent(anywhere ? "United States" : where) + (anywhere ? "" : "&distance=" + d) + (pr.remote === "exclude" ? "&f_WT=1%2C3" : "");
}

function viewLearned() {
  const all = H.learnedList(S);
  const short = all.filter((e) => !(e.kind === "text" && String(e.a).length > 160));
  const long = all.filter((e) => e.kind === "text" && String(e.a).length > 160);
  const lp = Object.entries(S.learnedProfile || {});
  const pf = {}; for (const g of Object.values(SEED.PROFILE)) Object.assign(pf, g.fields);
  const row = (e) => {
    const val = Array.isArray(e.a) ? e.a.join(", ") : String(e.a);
    const big = e.kind === "text" && val.length > 160;
    return `<div class="group learned ${e.enabled === false ? "off" : ""}">
      <div class="row"><b style="flex:1;font-family:var(--disp)">${esc(e.q)}</b>
        <label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" data-lon="${e.id}" ${e.enabled !== false ? "checked" : ""} style="width:auto"><span class="pill ${e.enabled !== false ? "ok" : ""}">${e.enabled !== false ? "auto-fill on" : "paused"}</span></label>
        <button class="small ghost" data-act="ldel" data-id="${e.id}">Delete</button></div>
      ${big ? `<textarea data-lval="${e.id}" style="min-height:160px;margin-top:8px">${esc(val)}</textarea>`
            : `<input data-lval="${e.id}" value="${esc(val)}" style="margin-top:8px" ${e.kind === "multi" ? 'title="Comma separated"' : ""}>`}
      <div class="muted" style="font-size:11px;margin-top:5px">${e.kind === "text" ? "typed answer" : e.kind === "multi" ? "checkboxes" : "picked option"} · ${e.override ? "your correction to a Profile fill" : e.source === "ai" ? "AI draft you kept" : "your answer"}${e.employer ? " · learned on " + esc(e.employer) : ""} · seen ${e.seen || 1}× · auto-filled ${e.uses || 0}× · ${new Date(e.updated).toLocaleDateString()}</div>
    </div>`;
  };
  return `<h1>Learned <em>·</em> ${all.length}</h1>
    <p class="sub">Every time you answer a question it couldn't fill, it saves your answer when you click Next, Submit or "I submitted it", then fills that question for you on the next application. {company} and {role} are swapped for each job.</p>
    <div class="banner"><b>HOW IT GETS SMARTER</b><br>Teal outline on a form = an answer it learned from you. Edit it there and the new version replaces the old one. Longer answers also teach the AI your voice and extra true facts. Passwords, ID or bank numbers, birth dates and consent boxes are never saved.</div>
    ${lp.length ? `<h2>Profile answers picked up from your forms</h2><div class="group">${lp.map(([k, v]) => `<div class="row" style="padding:3px 0"><span style="flex:1">${esc((pf[k] || {}).label || k)}</span><b>${esc(S.profile[k])}</b><span class="muted" style="font-size:11px">${v.from ? "from " + esc(v.from) : ""}</span></div>`).join("")}<p class="muted" style="font-size:11.5px;margin:8px 0 0">Change these on the Profile tab.</p></div>` : ""}
    ${all.length ? "" : `<div class="group"><p class="muted" style="margin:0">Nothing learned yet. Fill an application, answer the red, yellow or blank questions yourself, then click Next or Submit on the form.</p></div>`}
    ${short.length ? `<h2>Short answers (${short.length})</h2>${short.map(row).join("")}` : ""}
    ${long.length ? `<h2>Written answers (${long.length})</h2>${long.map(row).join("")}` : ""}
    ${all.length ? `<div class="row" style="margin-top:14px"><button data-act="lexport">Export learned answers (.json)</button><span class="spacer"></span><button class="ghost" data-act="lclear">Forget everything learned</button></div>` : ""}`;
}

function viewDocs() {
  const slot = (kind, label, hint) => {
    const f = S.files[kind];
    return `<div class="drop ${f ? "ok" : ""}"><div style="flex:1"><b>${esc(label)}</b><div class="muted" style="font-size:11.5px">${f ? `${esc(f.name)} · ${Math.round(f.size / 1024)} KB · added ${new Date(f.added).toLocaleDateString()}` : esc(hint)}</div></div>
      <button data-act="upload" data-kind="${kind}">${f ? "Replace" : "Upload PDF"}</button>${f ? `<button class="ghost small" data-act="rmfile" data-kind="${kind}">Remove</button>` : ""}</div>`;
  };
  const pj = previewJob || S.activeJobId;
  const out = outputs.cover;
  return `<h1>Documents</h1>
    <p class="sub">Files stay in this browser. The autofill attaches your resume when a form has a resume upload.</p>
    <div class="group"><h3>Resumes</h3><div style="display:grid;gap:8px">
      ${slot("resume_main", "Main resume", "Not uploaded yet. Use the Setup tab so it's read too.")}
      ${Object.keys(S.tracks || {}).filter((t) => t !== "main").map((t) => slot("resume_" + t, "Resume for " + H.trackLabel(S, t) + " jobs (optional)", "Not uploaded: your main resume is used for these jobs.")).join("")}
      ${slot("transcript", "Transcript (optional)", "Some employers and fellowships ask for one.")}
    </div><p class="muted" style="font-size:11.5px;margin:8px 0 0">Replacing the main resume here only swaps the file forms receive. To re-read a new resume into your profile, use <a data-go="setup">Setup</a>.</p></div>
    <div class="group"><h3>Cover letter</h3>
      <div class="row" style="margin-bottom:10px"><select data-preview style="max-width:420px">${jobOptions(pj)}</select>
        <button data-act="cover-fill">Fill template</button><button class="gold" data-act="cover-ai" ${S.settings.apiKey ? "" : "disabled"}>✦ Tailor with AI</button>
        ${out ? `<span class="spacer"></span><button data-act="copy" data-src="cover">Copy</button><button data-act="cover-dl">Download .txt</button>` : ""}</div>
      ${out ? `<div class="out" style="margin-bottom:12px">${esc(out)}</div>` : ""}
      <details><summary class="muted" style="cursor:pointer">Edit the template ({company} and {role} are swapped in)</summary>
        <textarea data-cover style="min-height:360px;margin-top:8px">${esc(S.coverLetter)}</textarea></details>
    </div>
    <input type="file" id="filepick" accept="application/pdf,.pdf,.docx,.doc" hidden>`;
}

function viewSettings() {
  const st = S.settings, P = AI.PROVIDERS[st.provider] || AI.PROVIDERS.anthropic;
  return `<h1>Settings</h1>
    <p class="sub">An AI key lets setup write your starter answers and cover letter, and tailors answers to each job. Without one, everything else still works.</p>
    ${locGroup(false)}
    <div class="group"><h3>AI provider</h3>
      <div class="grid2">
        <div class="field"><label>Provider</label><select data-set="provider">${Object.entries(AI.PROVIDERS).map(([k, p]) => `<option value="${k}" ${k === st.provider ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></div>
        <div class="field"><label>Model</label><input data-set="model" value="${esc(st.model)}" placeholder="${esc(P.defaultModel || "model name")}"></div>
        <div class="field" style="grid-column:1/-1"><label>API key</label><div class="row" style="flex-wrap:nowrap"><input type="password" id="apikey" data-set="apiKey" value="${esc(st.apiKey)}" placeholder="${esc(P.keyHint)}" autocomplete="off"><button class="small" data-act="showkey">Show</button><button class="gold" data-act="testkey">Test</button></div>
          <div class="hint">Stored only in this browser and sent only to the provider above. <a href="${P.keyUrl || "#"}" target="_blank">Get a ${st.provider === "openai" ? "ChatGPT (OpenAI)" : "Claude"} key</a>. Note: a ChatGPT Plus subscription is not an API key; API use is billed separately (usually pennies per application).</div></div>
        ${st.provider === "compatible" ? `<div class="field" style="grid-column:1/-1"><label>Base URL</label><input data-set="baseUrl" value="${esc(st.baseUrl)}" placeholder="https://openrouter.ai/api/v1"></div>` : ""}
      </div><div id="keyres" class="muted"></div>
      <label class="row" style="gap:8px;margin-top:10px;cursor:pointer"><input type="checkbox" data-auto ${st.autoAI !== false ? "checked" : ""}> <span>When I click <b>Fill this page</b>, have AI write any essay questions I don't have an answer for yet</span></label>
    </div>
    <div class="group"><h3>Pace</h3><div class="field" style="max-width:220px"><label>Applications per day</label><input type="number" min="1" max="30" data-set="perDay" value="${esc(st.perDay || 5)}"></div>
      <p class="muted" style="font-size:11.5px;margin:0">Your daily goal. About 15 minutes an application once your answers are set up.</p></div>
    <div class="group"><h3>Backup</h3><div class="row">
      <button data-act="export">Export backup (.json)</button><button data-act="import">Import backup</button>
      <span class="spacer"></span><button class="ghost" data-act="reset-tracker">Reset tracker</button><button class="ghost" data-act="reset-all">Reset everything</button></div>
      <p class="muted" style="font-size:11.5px">Backups leave out your API key and uploaded files.</p>
      <input type="file" id="importpick" accept="application/json,.json" hidden></div>
    <div class="group"><h3>What it will never do</h3>
      <ul class="muted" style="margin:0;padding-left:18px;font-family:var(--serif);font-size:15.5px">
        <li>Click Submit, create accounts, type passwords or solve CAPTCHAs.</li>
        <li>Tick consent, privacy, arbitration, "I certify" or AI-disclosure boxes.</li>
        <li>Guess authorization, sponsorship, citizenship, clearance, EEO, GPA or pay. Those fill only from answers you saved.</li>
        <li>Send your data anywhere except your chosen AI provider, and only when you press an AI button.</li>
      </ul></div>`;
}


// ------------------------------------------------------------------ setup (resume upload)
const setupState = { busy: false, step: "", error: "", paste: false, result: null, rerun: false };
const SETUP_STEPS = { read: "Reading your resume…", parse: "Pulling out your details…", ai1: "AI is reading your resume…", ai2: "AI is writing your starter answers and cover letter…", save: "Saving…" };

async function fileToB64(f) {
  return new Promise((r, x) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(",")[1]); fr.onerror = x; fr.readAsDataURL(f); });
}
function setStep(k) { setupState.step = k; if (view === "setup") render(); }

async function writeBankWithAI(onlyMissing) {
  AI.useState(S);
  const p = S.profile, name = H.fullName(S) || "the applicant";
  const contact = [p.phone, p.email].filter(Boolean).join(" · ");
  const questions = Object.entries(SEED.ANSWERS)
    .filter(([k]) => !onlyMissing || !String((S.answers[k] || {}).long || (S.answers[k] || {}).short || "").trim())
    .map(([key, a]) => ({ key, title: a.title }));
  if (!questions.length) return null;
  const out = await AI.writeBank(S.settings, { facts: S.facts || S.resumeText, name, contact, questions });
  applyWriting({ answers: out.answers || {}, cover: onlyMissing && S.coverLetter ? "" : String(out.cover_letter || "").replace(/—/g, ", ") });
  await saveNow();
  return out;
}
// Fill only answers you haven't approved; never overwrite a cover letter you edited yourself.
function applyWriting(w) {
  let n = 0;
  for (const [k, a] of Object.entries(w.answers || {})) {
    if (!S.answers[k] || S.answers[k].approved) continue;
    const short = String(a.short || "").replace(/—/g, ", ").trim(), long = String(a.long || "").replace(/—/g, ", ").trim();
    if (short || long) { S.answers[k] = { ...S.answers[k], short: short.slice(0, 600), long: (long || short).slice(0, 1200), approved: false }; n++; }
  }
  if (w.cover && (!S.coverLetter || S.coverFromSetup)) { S.coverLetter = w.cover; S.coverFromSetup = true; }
  return n;
}

async function runSetup(file, pasted) {
  if (setupState.busy) return;
  Object.assign(setupState, { busy: true, error: "", result: null });
  try {
    setStep("read");
    let text = "", fileRec = null;
    if (file) {
      if (file.size > 8 * 1024 * 1024) throw new Error("That file is over 8 MB. Upload a smaller PDF.");
      const r = await RESUME.extract(file);
      text = r.text;
      fileRec = { name: file.name, mime: file.type || (r.kind === "pdf" ? "application/pdf" : r.kind === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "text/plain"), b64: await fileToB64(file) };
    } else text = String(pasted || "");
    text = text.replace(/\u0000/g, "").trim();
    if (text.length < 80) throw new Error(file ? "Couldn't find text in that file. If it's a scanned image, paste your resume text instead." : "Paste the full text of your resume first.");
    if (fileRec) { await Store.putFile("resume_main", fileRec); S = await Store.load(); }

    const hasKey = !!(S.settings.apiKey || "").trim();
    let parsed, by = "basic", aiNote = "";
    if (hasKey) {
      try {
        setStep("ai1"); AI.useState(S);
        parsed = await AI.readResume(S.settings, text); by = "ai";
      } catch (e) { aiNote = "The AI step failed (" + e.message + "), so the basic reader was used. You can retry from this page."; }
    }
    if (!parsed) { setStep("parse"); parsed = RESUME.basicParse(text); }
    RESUME.apply(S, parsed, { text, by });
    let wrote = 0;
    if (by === "ai") {
      try { setStep("ai2"); await writeBankWithAI(false); wrote = Object.values(S.answers).filter((a) => String(a.long || "").trim()).length; }
      catch (e) { aiNote = "Your profile was read, but writing the answers failed (" + e.message + "). Try again from the Answers tab."; }
    }
    if (by !== "ai" || !wrote) applyWriting(RESUME.basicWriting(S));
    H.rescore(S);
    setStep("save"); await saveNow();
    setupState.result = { by, aiNote, file: fileRec ? fileRec.name : "pasted text" };
    setupState.rerun = false; setupState.paste = false;
  } catch (e) {
    setupState.error = e.message || String(e);
  } finally {
    setupState.busy = false; setupState.step = "";
    if (view === "setup") render(); else go("setup");
  }
}

function viewSetup() {
  const st = S.settings, P = AI.PROVIDERS[st.provider] || AI.PROVIDERS.anthropic, hasKey = !!(st.apiKey || "").trim();
  if (setupState.busy) return `<h1>Setting you up</h1><div class="group"><div class="spin"></div><p style="font-family:var(--serif);font-size:18px;margin:10px 0 0">${esc(SETUP_STEPS[setupState.step] || "Working…")}</p><p class="muted">This takes a few seconds${hasKey ? " (up to a minute with AI)" : ""}. Keep this tab open.</p></div>`;
  const read = S.resumeText && !setupState.rerun;
  if (read) return setupReview();
  return `<h1>Welcome to JobPilot</h1>
    <p class="sub">Upload your resume and JobPilot sets itself up around you: your profile, skills, work history, what jobs fit, Handshake searches, starter answers and a cover letter. Everything stays in this browser.</p>
    ${setupState.error ? `<div class="banner bad"><b>THAT DIDN'T WORK</b> · ${esc(setupState.error)}</div>` : ""}
    <div class="group"><h3>1 · Optional: add an AI key first</h3>
      <p class="muted" style="margin-top:0">Paste a Claude or ChatGPT API key and AI reads your resume, writes your starter answers and cover letter, and fills in essay questions on applications for you. Without a key, everything else still works and you write the essay answers yourself. You can add a key later in Settings.</p>
      <div class="grid2">
        <div class="field"><label>Provider</label><select data-set="provider">${Object.entries(AI.PROVIDERS).map(([k, p]) => `<option value="${k}" ${k === st.provider ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></div>
        <div class="field"><label>API key</label><input type="password" data-set="apiKey" value="${esc(st.apiKey)}" placeholder="${esc(P.keyHint)} (optional)" autocomplete="off"></div>
        ${st.provider === "compatible" ? `<div class="field"><label>Base URL</label><input data-set="baseUrl" value="${esc(st.baseUrl)}" placeholder="https://openrouter.ai/api/v1"></div><div class="field"><label>Model</label><input data-set="model" value="${esc(st.model)}"></div>` : ""}
      </div>
      <p class="muted" style="font-size:11.5px;margin:0">${hasKey ? "✓ Key saved. Setup will use AI." : `<a href="${P.keyUrl || "#"}" target="_blank">Get a ${st.provider === "openai" ? "ChatGPT (OpenAI)" : "Claude"} API key</a>. It's stored only in this browser.`}</p></div>
    <div class="group"><h3>2 · Upload your resume</h3>
      <div class="drop" id="dropzone" data-act="setup-pick">
        <b>Drop your resume here</b><span>or click to choose a file · PDF, Word (.docx) or .txt</span>
      </div>
      <input type="file" id="resumepick" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" hidden>
      <div class="row" style="margin-top:10px"><button class="small ghost" data-act="setup-paste">${setupState.paste ? "Hide paste box" : "Or paste the text instead"}</button>
        ${setupState.rerun ? `<button class="small ghost" data-act="setup-cancel">Cancel</button>` : ""}</div>
      ${setupState.paste ? `<div class="field" style="margin-top:10px"><textarea id="pastebox" style="min-height:220px;font:12.5px var(--mono)" placeholder="Paste your whole resume here"></textarea></div><button class="gold" data-act="setup-run-paste">Build my profile</button>` : ""}
    </div>
    <p class="muted" style="font-size:11.5px">Nothing is sent anywhere unless you added an AI key, and then only to that provider.</p>`;
}

function setupReview() {
  const p = S.profile, r = setupState.result, val = (k) => esc(p[k] || "");
  const row = (label, v, go2) => `<tr><td class="muted" style="width:34%">${label}</td><td>${v || `<span class="muted">not found${go2 ? ` · <a data-go="${go2}">add it</a>` : ""}</span>`}</td></tr>`;
  const written = Object.values(S.answers).filter((a) => String(a.long || a.short || "").trim()).length;
  const tracks = Object.values(S.tracks || {}).map((t) => t.label);
  return `<h1>${p.first_name ? "Here's what I found, " + esc(p.preferred_name || p.first_name) : "Here's what I found"}</h1>
    <p class="sub">Read from ${esc(r ? r.file : S.files.resume_main ? S.files.resume_main.name : "your resume")} ${S.parsedBy === "ai" ? "by AI" : "with the built-in reader"}. Fix anything wrong on the Profile tab; you can re-upload any time.</p>
    ${r && r.aiNote ? `<div class="banner bad">${esc(r.aiNote)}</div>` : ""}
    <div class="group"><h3>You</h3><table><tbody>
      ${row("Name", [val("first_name"), val("last_name")].filter(Boolean).join(" "), "profile")}
      ${row("Email", val("email"), "profile")}${row("Phone", val("phone"), "profile")}
      ${row("Location", [val("city"), val("state_abbr") || val("state"), val("zip")].filter(Boolean).join(", "), "profile")}
      ${row("School", val("school"), "profile")}
      ${row("Degree", [val("degree"), val("major")].filter(Boolean).join(" in "), "profile")}
      ${row("Graduation", [val("grad_month"), val("grad_year")].filter(Boolean).join(" "), "profile")}
      ${row("Most recent role", [val("current_title"), val("current_company")].filter(Boolean).join(" at "), "profile")}
      ${row("Links", ["linkedin", "github", "portfolio"].filter((k) => p[k]).map((k) => `<a href="${esc(/^https?:/.test(p[k]) ? p[k] : "https://" + p[k])}" target="_blank">${esc(String(p[k]).replace(/^https?:\/\/(www\.)?/, ""))}</a>`).join(" · "), "profile")}
    </tbody></table></div>
    <div class="group"><h3>Work history · ${(S.experience || []).length} roles</h3>
      ${(S.experience || []).slice(0, 6).map((x) => `<div style="margin-bottom:6px"><b>${esc(x.title)}</b>${x.company ? " · " + esc(x.company) : ""} <span class="muted">${esc([x.start, x.end].filter(Boolean).join(" – "))}</span></div>`).join("") || `<p class="muted">None found. Add details on the Profile tab if a form needs them.</p>`}</div>
    <div class="group"><h3>What it'll look for</h3>
      <p style="margin:0 0 6px"><span class="muted">Resume versions:</span> ${tracks.map((t) => `<span class="chip">${esc(t)}</span>`).join(" ")}</p>
      <p style="margin:0 0 6px"><span class="muted">Skills:</span> ${esc((S.skills.main || []).slice(0, 14).join(", ")) || '<span class="muted">none found</span>'}</p>
      <p style="margin:0 0 6px"><span class="muted">Job-title words for fit scores:</span> ${esc((S.keywords || []).join(", ")) || '<span class="muted">none yet · <a data-go="profile">add some</a></span>'}</p>
      ${(S.targetRoles || []).length && S.parsedBy === "ai" ? `<p style="margin:0 0 6px"><span class="muted">Roles you fit:</span> ${esc(S.targetRoles.join(", "))}</p>` : ""}
      <p style="margin:0"><span class="muted">Handshake searches:</span> ${esc((S.searches || []).map((x) => x[0]).join(" · ")) || "defaults"}</p></div>
    <div class="group"><h3>Answers and cover letter</h3>
      <p style="margin:0">${written} of ${Object.keys(SEED.ANSWERS).length} starter answers written${S.coverLetter ? " · cover letter ready" : ""}. ${written < Object.keys(SEED.ANSWERS).length ? (S.settings.apiKey ? "The rest can be written on the Answers tab." : "Add an AI key in Settings to have the rest written from your resume, or write them yourself.") : ""}</p></div>
    ${locGroup(false)}
    <div class="group"><h3>Only you can answer these</h3>
      <p class="muted" style="margin:0">Work authorization, sponsorship, relocation, start date, pay and EEO answers are never guessed. Set them once on the <a data-go="profile">Profile</a> tab; until then, forms leave those questions blank and flag them.</p></div>
    <div class="row">${S.setupDone ? `<button class="gold" data-go="today">Go to Today</button>` : `<button class="gold" data-act="setup-done">Looks good, let's go</button>`}
      <button data-go="profile">Fix details on Profile</button><span class="spacer"></span><button class="ghost" data-act="setup-again">Upload a different resume</button></div>`;
}

// ------------------------------------------------------------------ render
function render() {
  $$("#nav a").forEach((a) => a.classList.toggle("on", a.dataset.v === view));
  const v = { today: viewToday, queue: viewQueue, tracker: viewTracker, profile: viewProfile, answers: viewAnswers, learned: viewLearned, found: viewFound, docs: viewDocs, settings: viewSettings, setup: viewSetup }[view] || viewToday;
  $("#view").innerHTML = v();
  $$("[data-ans]").forEach(updateCount);
  renderRail();
}
function updateCount(ta) {
  const k = ta.dataset.ans, ver = ta.dataset.ver, max = ver === "short" ? 600 : 1200;
  const el = $(`[data-cnt="${k}-${ver}"]`);
  if (el) { el.textContent = `${ta.value.length} / ${max}`; el.classList.toggle("over", ta.value.length > max); }
}

// ------------------------------------------------------------------ events
document.addEventListener("click", async (e) => {
  const nav = e.target.closest("#nav a, [data-go]");
  if (nav) { go(nav.dataset.v || nav.dataset.go); return; }
  const ff = e.target.closest("[data-ff]");
  if (ff) { foundFilter = ff.dataset.ff; render(); return; }
  const qf = e.target.closest("[data-qf]");
  if (qf) { qFilter = qf.dataset.qf; render(); return; }
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const id = b.dataset.id, act = b.dataset.act;
  const job = id && H.job(S, id);
  try {
    switch (act) {
      case "start":
        S.activeJobId = id;
        if (!H.done(job.t.status)) setStatus(id, "progress");
        await saveNow();
        if (job.url || job.handshake) window.open(job.url || job.handshake, "_blank");
        render(); toast(`#${job.n} is now active in the autofill`);
        break;
      case "exp-add":
        S.experience = [...(S.experience || []), { title: "", company: "", location: "", start: "", end: "", summary: "" }];
        await saveNow(); render();
        { const n = S.experience.length - 1, el = $(`#exp-${n}-title`); if (el) { el.scrollIntoView({ block: "center" }); el.focus(); } }
        break;
      case "exp-del": {
        const i = +b.dataset.i, x = S.experience[i], was = topRole();
        if ((x.title || x.company) && !confirm(`Remove ${[x.title, x.company].filter(Boolean).join(" at ")} from your work history?`)) break;
        S.experience.splice(i, 1); syncCurrent(was); await saveNow(); render(); break;
      }
      case "exp-up": case "exp-down": {
        const i = +b.dataset.i, j = act === "exp-up" ? i - 1 : i + 1;
        if (j < 0 || j >= S.experience.length) break;
        const was = topRole();
        [S.experience[i], S.experience[j]] = [S.experience[j], S.experience[i]];
        syncCurrent(was); await saveNow(); render();
        const btn = document.querySelector(`[data-act="${act}"][data-i="${j}"]`); if (btn && !btn.disabled) btn.focus();
        break;
      }
      case "rmjob":
        if (!confirm(`Remove #${job.n} ${job.employer} from your queue?`)) break;
        delete S.customJobs[id]; delete S.tracker[id];
        if (S.activeJobId === id) { const nx = jobs().find((x) => !H.done(x.t.status)); S.activeJobId = nx ? nx.id : null; }
        for (const f of Object.values(S.found || {})) if (f.queuedAs === job.n) { f.status = "new"; delete f.queuedAs; }
        await saveNow(); render(); break;
      case "addjob": {
        const r = await chrome.runtime.sendMessage({ type: "addJob", job: { title: $("#aj-title").value, employer: $("#aj-emp").value, url: $("#aj-url").value, location: $("#aj-loc").value, closes: $("#aj-closes").value } });
        if (r && r.error) { toast(r.error); break; }
        S = await Store.load(); render();
        toast(r && r.queued ? `Added as #${r.n}` : r && r.dup ? `Already in your queue as #${r.dup}` : "Couldn't add it");
        break;
      }
      case "setup-pick": $("#resumepick").click(); break;
      case "setup-paste": setupState.paste = !setupState.paste; render(); break;
      case "setup-run-paste": await runSetup(null, $("#pastebox").value); break;
      case "setup-done": S.setupDone = true; await saveNow(); setupState.result = null; go("today"); break;
      case "setup-again": setupState.result = null; setupState.rerun = true; setupState.error = ""; render(); break;
      case "setup-cancel": setupState.rerun = false; setupState.error = ""; render(); break;
      case "ai-bank": {
        b.disabled = true; b.textContent = "Writing…";
        await writeBankWithAI(true);
        render(); toast("Written from your resume. Read each one, then approve."); break;
      }
      case "hs": window.open(job.handshake, "_blank"); break;
      case "submitted": setStatus(id, "submitted"); {
        const next = jobs().find((x) => !H.done(x.t.status));
        if (S.activeJobId === id && next) S.activeJobId = next.id;
      } await saveNow(); render(); toast("Logged. Follow-up in 7 days."); break;
      case "followed": S.tracker[id].status = "submitted"; S.tracker[id].followUp = H.addDays(today(), 14); S.tracker[id].notes = ((S.tracker[id].notes || "") + " · followed up " + H.fmtDate(today())).replace(/^ · /, ""); await saveNow(); render(); break;
      case "csv": exportCSV(); break;
      case "ans-preview": {
        const k = b.dataset.k, j = H.job(S, previewJob || S.activeJobId) || SAMPLE_JOB;
        outputs["ans-" + k] = H.fillTokens(S.answers[k].long, j); render(); break;
      }
      case "ans-ai": {
        const k = b.dataset.k, j = H.job(S, previewJob || S.activeJobId) || SAMPLE_JOB;
        b.disabled = true; b.textContent = "Tailoring…"; AI.useState(S);
        outputs["ans-" + k] = await AI.draftAnswer(S.settings, { question: SEED.ANSWERS[k].title, limit: 1200, job: j, starter: H.fillTokens(S.answers[k].long, j), examples: AI.examplesFrom(S) });
        render(); break;
      }
      case "use-out": { const k = b.dataset.k; S.answers[k].long = outputs["ans-" + k]; await saveNow(); render(); toast("Saved as the long version"); break; }
      case "ai-tighten": {
        const k = b.dataset.k, ver = b.dataset.ver;
        b.disabled = true; b.textContent = "…"; AI.useState(S);
        S.answers[k][ver] = await AI.refine(S.settings, { text: S.answers[k][ver], limit: ver === "short" ? 600 : 1200 });
        await saveNow(); render(); toast("Tightened. Read it, then approve."); break;
      }
      case "copy": await navigator.clipboard.writeText(outputs[b.dataset.src] || ""); toast("Copied"); break;
      case "cover-fill": outputs.cover = H.fillTokens(S.coverLetter, H.job(S, previewJob || S.activeJobId) || SAMPLE_JOB); render(); break;
      case "cover-ai": b.disabled = true; b.textContent = "Writing…"; AI.useState(S); outputs.cover = await AI.coverLetter(S.settings, { job: H.job(S, previewJob || S.activeJobId) || SAMPLE_JOB, template: S.coverLetter }); render(); break;
      case "cover-dl": { const j = H.job(S, previewJob || S.activeJobId); download(`${(S.profile.last_name || "My")}_${(S.profile.first_name || "")}_Cover_${((j || SAMPLE_JOB).employer).replace(/\W+/g, "_")}.txt`.replace(/__+/g, "_"), outputs.cover, "text/plain"); break; }
      case "upload": { const fp = $("#filepick"); fp.dataset.kind = b.dataset.kind; fp.value = ""; fp.click(); break; }
      case "rmfile": await Store.delFile(b.dataset.kind); S = await Store.load(); render(); break;
      case "showkey": { const k = $("#apikey"); k.type = k.type === "password" ? "text" : "password"; b.textContent = k.type === "password" ? "Show" : "Hide"; break; }
      case "testkey": {
        $("#keyres").textContent = "Testing…";
        try { const r = await AI.test(S.settings); $("#keyres").innerHTML = `<span class="pill ok">connected</span> model replied: ${esc(r.slice(0, 40))}`; }
        catch (err) { $("#keyres").innerHTML = `<span class="pill no">failed</span> ${esc(err.message)}`; }
        break;
      }
      case "export": { const copy = JSON.parse(JSON.stringify(S)); copy.settings.apiKey = ""; download(`jobpilot-backup-${today()}.json`, JSON.stringify(copy, null, 2), "application/json"); break; }
      case "import": $("#importpick").click(); break;
      case "search": {
        const q = b.hasAttribute("data-custom") ? ($("#customq").value || "").trim() : b.dataset.q;
        if (!q) { toast("Type a job title first"); $("#customq").focus(); break; }
        window.open(searchUrl(b.dataset.site, q), "_blank"); break;
      }
      case "showfar": S.settings.loc = { ...H.locPrefs(S), hideFar: false }; await saveNow(); render(); break;
      case "hsopen": window.open(S.found[id].url, "_blank"); break;
      case "hsdismiss": S.found[id].status = "dismissed"; await saveNow(); render(); break;
      case "hsrestore": S.found[id].status = "new"; await saveNow(); render(); break;
      case "hsq": {
        const r = await chrome.runtime.sendMessage({ type: "hs.queue", hsId: id });
        S = await Store.load(); render();
        toast(r && r.queued ? `Added as #${r.n}. It's on the Today tab.` : r && r.dup ? `Already in your queue as #${r.dup}` : "Couldn't add it");
        break;
      }
      case "hsfit": {
        b.disabled = true; b.textContent = "Checking…";
        const r = await chrome.runtime.sendMessage({ type: "hs.fit", hsId: id });
        if (r && r.error) throw new Error(r.error);
        S = await Store.load(); render(); break;
      }
      case "ldel": delete S.learned[id]; await saveNow(); render(); toast("Deleted"); break;
      case "lclear": if (confirm("Forget every learned answer? Profile answers stay.")) { S.learned = {}; await saveNow(); render(); } break;
      case "lexport": download(`jobpilot-learned-${today()}.json`, JSON.stringify(H.learnedList(S), null, 2), "application/json"); break;
      case "reset-tracker": if (confirm("Clear every status, date and confirmation number?")) { S.tracker = {}; await saveNow(); render(); } break;
      case "reset-all": if (confirm("Erase your profile, answers, queue, tracker and settings and start over from Setup? Uploaded files stay.")) { S = await Store.reset(); go("setup"); } break;
    }
  } catch (err) {
    toast("Error: " + err.message);
    if (b) { b.disabled = false; }
    render();
  }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.tk && t.tagName === "INPUT") { const id = t.dataset.id; S.tracker[id] = { ...(S.tracker[id] || { status: "queued" }), [t.dataset.tk]: t.value }; saveSoon(); }
  else if (t.dataset.pf !== undefined && t.tagName !== "SELECT") { S.profile[t.dataset.pf] = t.value; t.classList.remove("need"); saveSoon(); }
  else if (t.dataset.exp !== undefined) {
    const x = S.experience[+t.dataset.exp]; if (!x) return;
    const was = topRole();
    x[t.dataset.k] = t.value;
    if (+t.dataset.exp === 0 && (t.dataset.k === "title" || t.dataset.k === "company")) {
      syncCurrent(was);
      for (const k of ["current_title", "current_company"]) { const el = $("#pf-" + k); if (el && el !== t) el.value = S.profile[k] || ""; }
    }
    saveSoon();
  }
  else if (t.dataset.ans) { S.answers[t.dataset.ans][t.dataset.ver] = t.value; updateCount(t); saveSoon(); }
  else if (t.hasAttribute("data-kw")) { S.keywords = t.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean); saveSoon(); }
  else if (t.dataset.skill) { S.skills[t.dataset.skill] = t.value.split(",").map((x) => x.trim()).filter(Boolean); saveSoon(); }
  else if (t.hasAttribute("data-cover")) { S.coverLetter = t.value; S.coverFromSetup = false; saveSoon(); }
  else if (t.dataset.lval) {
    const e = S.learned[t.dataset.lval]; if (!e) return;
    e.a = e.kind === "multi" ? t.value.split(",").map((x) => x.trim()).filter(Boolean) : t.value;
    e.updated = new Date().toISOString(); e.source = "you"; saveSoon();
  }
  else if (t.hasAttribute("data-auto")) { S.settings.autoAI = t.checked; saveSoon(); }
  else if (t.dataset.set && t.tagName === "INPUT") { S.settings[t.dataset.set] = t.type === "number" ? +t.value : t.value.trim(); saveSoon(); }
});

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.dataset.loc) {
    const k = t.dataset.loc, pr = H.locPrefs(S);
    pr[k] = k === "radius" ? +t.value : k === "hideFar" ? t.checked : t.value.trim();
    S.settings.loc = pr;
    const n = H.rescore(S); await saveNow(); render();
    if (k !== "hideFar" && n) toast(`Re-scored ${n} job${n === 1 ? "" : "s"} for ${searchWhere()}`);
    return;
  }
  if (["city", "state", "state_abbr"].includes(t.dataset.pf)) { H.rescore(S); saveSoon(); }
  if (t.dataset.tk === "status") { setStatus(t.dataset.id, t.value); await saveNow(); render(); }
  else if (t.dataset.pf !== undefined && t.tagName === "SELECT") { S.profile[t.dataset.pf] = t.value; await saveNow(); render(); }
  else if (t.dataset.lon) { const e = S.learned[t.dataset.lon]; if (e) { e.enabled = t.checked; e.updated = new Date().toISOString(); await saveNow(); render(); } }
  else if (t.dataset.approve) { S.answers[t.dataset.approve].approved = t.checked; await saveNow(); render(); }
  else if (t.hasAttribute("data-preview")) { previewJob = t.value; for (const k of Object.keys(outputs)) delete outputs[k]; render(); }
  else if (t.dataset.set === "provider") { S.settings.provider = t.value; S.settings.model = AI.PROVIDERS[t.value].defaultModel; await saveNow(); render(); }
  else if (t.id === "resumepick" && t.files[0]) { await runSetup(t.files[0]); }
  else if (t.id === "filepick" && t.files[0]) {
    const f = t.files[0];
    if (f.size > 8 * 1024 * 1024) { toast("That file is over 8 MB"); return; }
    const b64 = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(",")[1]); fr.readAsDataURL(f); });
    await Store.putFile(t.dataset.kind, { name: f.name, mime: f.type || "application/pdf", b64 });
    S = await Store.load(); render(); toast("Saved " + f.name);
  } else if (t.id === "importpick" && t.files[0]) {
    try {
      const data = JSON.parse(await t.files[0].text());
      const key = S.settings.apiKey;
      S = { ...(await Store.load()), ...data };
      S.settings = { ...S.settings, apiKey: key };
      await saveNow(); S = await Store.load(); render(); toast("Backup restored");
    } catch (err) { toast("Not a valid backup file"); }
  }
});

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCSV() {
  const rows = [["Queue #", "Employer", "Role", "Mode", "Closes", "Fit score", "Resume", "Date applied", "Portal", "Confirmation number", "Status", "Follow-up date", "Notes", "URL"]];
  for (const j of jobs()) rows.push([j.n, j.employer, j.role, j.mode, j.closes, j.score ?? "", H.trackLabel(S, j.track), j.t.applied || "", H.emp(j).portal, j.t.conf || "", H.STATUS[j.t.status] || j.t.status, j.t.followUp || "", j.t.notes || "", j.url || j.handshake]);
  const csv = rows.map((r) => r.map((c) => { const s = String(c); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(",")).join("\n");
  download(`JobPilot_Tracker_${today()}.csv`, csv, "text/csv");
}

// live updates when the popup or a page logs a submission
if (isExt && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener(async (ch) => {
    if (!ch.jps_state_v1 || !ch.jps_state_v1.newValue || setupState.busy) return;
    const fresh = await Store.load();
    if (fresh.savedAt && S.savedAt && fresh.savedAt === S.savedAt) return; // our own save
    const editing = document.activeElement && document.activeElement.matches("input, textarea, select");
    if (!editing) { S = fresh; render(); return; }
    // Mid-edit: keep what is being typed, but take submissions logged from the popup or a job page,
    // so the next save here can't overwrite them.
    S.tracker = { ...fresh.tracker, ...Object.fromEntries(Object.entries(S.tracker).filter(([id, t]) => (t.updated || "") > ((fresh.tracker[id] || {}).updated || ""))) };
    S.activeJobId = fresh.activeJobId;
    S.files = fresh.files;
    const newer = (mine, theirs) => (mine && (mine.updated || "") > ((theirs || {}).updated || "") ? mine : theirs);
    const ids = new Set([...Object.keys(fresh.learned || {}), ...Object.keys(S.learned || {})]);
    const merged = {}; for (const id of ids) { const v = newer(S.learned[id], fresh.learned[id]); if (v) merged[id] = v; }
    S.learned = merged;
    S.learnedProfile = fresh.learnedProfile;
    for (const k of Object.keys(fresh.learnedProfile || {})) if (!String(S.profile[k] || "").trim()) S.profile[k] = fresh.profile[k];
    renderRail();
  });
}

(async () => { S = await Store.load(); if (!S.setupDone && !["settings", "setup"].includes(view)) view = "setup"; render(); })();

// drag and drop a resume onto the Setup page
document.addEventListener("dragover", (e) => { const z = e.target.closest && e.target.closest("#dropzone"); if (z) { e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", (e) => { const z = e.target.closest && e.target.closest("#dropzone"); if (z) z.classList.remove("over"); });
document.addEventListener("drop", (e) => {
  const z = e.target.closest && e.target.closest("#dropzone");
  if (!z) { if (e.dataTransfer && e.dataTransfer.files.length) e.preventDefault(); return; }
  e.preventDefault(); z.classList.remove("over");
  const f = e.dataTransfer.files[0]; if (f) runSetup(f);
});

// links like dashboard.html#setup from the popup or a bookmark
window.addEventListener("hashchange", () => {
  let v = location.hash.slice(1); if (!v || !S) return;
  if (!S.setupDone && !["settings", "setup"].includes(v)) v = "setup";
  if (v !== view) { view = v; render(); window.scrollTo(0, 0); }
});
