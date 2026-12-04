const SEED = window.JPS_SEED, Store = window.JPS_STORE, H = window.JPS_H;
const $ = (id) => document.getElementById(id);
const send = (m) => new Promise((r) => chrome.runtime.sendMessage(m, (x) => r(x || { error: (chrome.runtime.lastError && chrome.runtime.lastError.message) || "No response from the extension. Reload it in chrome://extensions." })));
const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let state, tab;

async function render() {
  state = await Store.load();
  const jobs = H.jobs(state);
  const sub = jobs.filter((j) => ["submitted", "interview", "rejected", "offer"].includes(j.t.status)).length;
  const today = H.todayISO();
  const todayCount = jobs.filter((j) => j.t.applied === today).length;
  const total = H.total(state), goal = state.settings.perDay || 5;
  $("who").textContent = state.profile.first_name ? "· " + state.profile.first_name : "";
  $("prog").textContent = `${sub}/${total} sent · today ${todayCount}/${goal}`;
  $("barfill").style.width = (total ? (sub / total) * 100 : 0) + "%";
  $("setupbox").hidden = !!state.setupDone;

  const sel = $("jobsel");
  const open = jobs.filter((j) => !H.done(j.t.status)), done = jobs.filter((j) => H.done(j.t.status));
  const opt = (j) => `<option value="${j.id}">${H.done(j.t.status) ? "✓ " : ""}#${j.n} ${esc(j.employer)} · ${esc(H.roleShort(j.role)).slice(0, 44)}</option>`;
  sel.innerHTML = `<option value="">— No job selected (fills your profile only) —</option>` +
    (open.length ? `<optgroup label="To apply">${open.map(opt).join("")}</optgroup>` : "") +
    (done.length ? `<optgroup label="Done">${done.map(opt).join("")}</optgroup>` : "");
  sel.value = state.activeJobId && H.job(state, state.activeJobId) ? state.activeJobId : "";

  const j = H.job(state, state.activeJobId);
  const isWeb = tab && /^https?:/.test(tab.url || "");
  const onHS = tab && /joinhandshake\.com/.test(tab.url || "");
  if (!j) {
    $("jobcard").innerHTML = jobs.length
      ? `<div class="e">No job selected</div><div class="r">Pick one above so answers and the cover letter name the right company and role. Fill still works without one.</div>`
      : `<div class="e">Your queue is empty</div><div class="r">Find jobs on Handshake (the JobPilot bar's ＋ Queue button), add this page below, or paste a link on the dashboard's Today tab.</div>`;
  } else {
    const e = H.emp(j);
    const left = j.closes ? H.daysLeft(j.closes) : null;
    $("jobcard").innerHTML = `
      <div class="e">${esc(j.employer)}</div>
      <div class="r">${esc(j.role)}</div>
      <div class="chips">
        ${j.score != null ? `<span class="chip ${j.score >= 75 ? "t1" : ""}">fit ${j.score}</span>` : ""}
        <span class="chip">${esc(H.trackLabel(state, j.track))}</span>
        ${j.mode ? `<span class="chip">${esc(j.mode)}</span>` : ""}
        ${j.miles != null ? `<span class="chip">${j.miles} mi</span>` : ""}
        <span class="chip ${left !== null && left <= 3 ? "hot" : ""}">${j.closes ? `closes ${H.fmtDate(j.closes)}${left >= 0 ? ` (${left}d)` : " (past)"}` : "no deadline listed"}</span>
        <span class="chip">${esc(H.STATUS[j.t.status] || j.t.status)}</span>
      </div>
      <div class="docs">${esc(e.portal)}${j.note ? "<br>" + esc(j.note) : ""}</div>`;
  }
  // a page that isn't in the queue yet: offer to add it
  const known = isWeb && jobs.some((x) => x.url && tab.url && x.url.split("#")[0] === tab.url.split("#")[0]);
  $("addtab").hidden = !isWeb || onHS || known;
  $("open").disabled = !j || !(j.url || j.handshake);
  $("done").disabled = !j;
  $("detect").hidden = true;

  $("hsbox").hidden = !onHS;
  $("ai").disabled = !state.settings.apiKey;
  $("ai").title = state.settings.apiKey ? "" : "Add an API key in Dashboard → Settings";
}

async function setActive(id) {
  await Store.update((s) => { s.activeJobId = id || null; if (id) s.tracker[id] = { ...(s.tracker[id] || {}), status: (s.tracker[id] && s.tracker[id].status) || "queued" }; });
  render();
}

function summarize(results) {
  if (!results || !results.length) return "No application fields found on this page. If it's a multi-step form, click Fill again on each step.";
  const err = results.find((r) => r.error);
  if (err) return err.error;
  const t = results.reduce((a, r) => ({ filled: a.filled + r.filled, essay: a.essay + r.essay.length, check: a.check + r.check.length, you: a.you + r.you.length + r.never.length, up: a.up.concat(r.uploaded) }), { filled: 0, essay: 0, check: 0, you: 0, up: [] });
  return `Filled ${t.filled} · ${t.essay} answers · ${t.check} to check · ${t.you} for you${t.up.length ? "\nUploaded " + t.up.join(", ") : ""}\nThe panel on the page lists every flagged field.`;
}

$("jobsel").onchange = (e) => setActive(e.target.value);
$("fill").onclick = async () => {
  $("out").textContent = "Filling…";
  await Store.update((s) => { if (!s.activeJobId) return; const t = s.tracker[s.activeJobId] || {}; if (!t.status || t.status === "queued") s.tracker[s.activeJobId] = { ...t, status: "progress" }; });
  const res = await send({ type: "fillTab", tabId: tab.id });
  $("out").textContent = res.error ? "Couldn't fill this page: " + res.error : summarize(res.results);
  render();
};
$("ai").onclick = async () => {
  $("out").textContent = "Drafting with AI… (the page panel shows progress)";
  const res = await send({ type: "aiTab", tabId: tab.id });
  const r = (res.results || [])[0];
  $("out").textContent = res.error ? res.error : r ? (r.errors && r.errors.length ? "AI error: " + r.errors[0] : `Drafted ${r.done}. ${r.flagged ? r.flagged + " left for you." : ""} Read each before submitting.`) : "Fill the page first.";
};
$("open").onclick = async () => {
  const j = H.job(state, state.activeJobId);
  chrome.tabs.create({ url: j.url || j.handshake });
};
$("done").onclick = () => { $("subbox").style.display = "block"; $("conf").focus(); };
$("cancel").onclick = () => { $("subbox").style.display = "none"; };
$("confirm").onclick = async () => {
  const res = await chrome.runtime.sendMessage({ type: "markSubmitted", conf: $("conf").value.trim(), url: tab && tab.url, tabId: tab && tab.id });
  $("subbox").style.display = "none"; $("conf").value = "";
  $("out").textContent = res && res.ok ? `Logged #${res.n} as submitted. Follow up ${res.followUp}.` : (res && res.error) || "Couldn't log it.";
  render();
};
$("hsall").onclick = async () => {
  $("out").textContent = "Reading this Handshake page…";
  const r = await send({ type: "hs.pageJobs", tabId: tab.id });
  $("out").textContent = r.error ? r.error : `Saved ${r.added} new and updated ${r.updated} of ${r.count} jobs on this page${r.dupes ? ` (${r.dupes} already in your queue)` : ""}. Open Dashboard → Found to review them.`;
};
$("hsone").onclick = async () => {
  $("out").textContent = "Adding the job you have open…";
  const r = await send({ type: "hs.pageJobs", tabId: tab.id, queueCurrent: true });
  $("out").textContent = r.error ? r.error : r.queuedN ? `Added to your queue as #${r.queuedN} and selected it for autofill.` : r.dupCurrent ? `That job is already in your queue (#${r.dupCurrent}).` : "Open a job on Handshake first, then try again.";
  if (r.queuedN) { await Store.update((s) => { const j = H.jobs(s).find((x) => x.n === r.queuedN); if (j) s.activeJobId = j.id; }); render(); }
};
$("dash").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
$("gosetup").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#setup") });
$("addtab").onclick = async () => {
  const host = (() => { try { return new URL(tab.url).hostname.replace(/^www\./, ""); } catch (e) { return ""; } })();
  const title = String(tab.title || "").split(/\s[|\-–—]\s/)[0].trim().slice(0, 120);
  const r = await send({ type: "addJob", job: { title: title || "Job at " + host, employer: host.split(".").slice(-2, -1)[0] ? host.split(".").slice(-2, -1)[0].replace(/^./, (c) => c.toUpperCase()) : host, url: tab.url } });
  $("out").textContent = r.error ? r.error : r.queued ? `Added as #${r.n} and selected it. Fix the title or employer on the dashboard if they look off.` : r.dup ? `Already in your queue as #${r.dup}.` : "Couldn't add it.";
  if (r.queued) await Store.update((s) => { const j = H.jobs(s).find((x) => x.n === r.n); if (j) s.activeJobId = j.id; });
  render();
};

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  render();
})();
