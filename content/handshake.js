/* JobPilot on Handshake.
 * Reads only the Handshake page you have open, while you are logged in. It never loads other pages,
 * clicks through results or applies for you; it adds what you are looking at to JobPilot. */
(() => {
  if (window.__JPS_HS) return;
  const send = (m) => new Promise((r) => { try { chrome.runtime.sendMessage(m, (x) => r(x || {})); } catch (e) { r({ error: String(e) }); } });
  const txt = (el) => (el ? (el.innerText || el.textContent || "").replace(/[ \t]+/g, " ").trim() : "");
  const lines = (el) => txt(el).split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const jobUrl = (id) => location.origin + "/job-search/" + id;
  const idFromPath = () => { const m = location.pathname.match(/\/(?:job-search|jobs|stu\/jobs)\/(\d+)/); return m ? m[1] : null; };
  const TYPE_RE = /^(internship|full[- ]time|part[- ]time|co-?op|on[- ]campus|fellowship|temporary|contract|seasonal)/i;
  const AGE_RE = /^(\d+\s*(h|hr|d|wk|w|mo|yr)s?\s*ago|new|today|yesterday|promoted|∙|·)$/i;

  // ---------------------------------------------------------------- result cards (search list)
  function parseCard(card) {
    const hook = card.getAttribute("data-hook") || "";
    const id = (hook.match(/(\d{5,})/) || [])[1];
    if (!id) return null;
    const region = card.querySelector("[role='region']") || card;
    const titleEl = region.querySelector("[id][aria-label]") || (region.getAttribute("aria-labelledby") && document.getElementById(region.getAttribute("aria-labelledby")));
    const L = lines(region);
    const employer = txt(region.querySelector("span")) || L[0] || "";
    const title = txt(titleEl) || L[1] || "";
    const payLine = L.find((l) => /\$|internship|full[- ]time|part[- ]time|co-?op/i.test(l) && l !== title) || "";
    const parts = payLine.split(/\s*[·∙]\s*/);
    const pay = parts.find((p) => /\$/.test(p)) || "";
    const type = parts.find((p) => TYPE_RE.test(p)) || "";
    const dates = parts.filter((p) => p !== pay && p !== type).join(" · ");
    const footer = card.querySelector("[data-hook='job-result-card-footer']");
    const fParts = (footer ? txt(footer) : L.slice(3).join(" ∙ ")).split(/\s*[∙·\n]\s*/).map((s) => s.trim()).filter((s) => s && !AGE_RE.test(s));
    const location_ = fParts.find((p) => /,|remote|hybrid|onsite|united states/i.test(p)) || fParts[0] || "";
    return { hsId: id, title, employer, pay, type, dates, location: location_, url: jobUrl(id), source: "card" };
  }
  const cards = () => [...document.querySelectorAll("[data-hook^='job-result-card |'], [data-hook^='job-result-card|']")].map(parseCard).filter((j) => j && j.title);

  // ---------------------------------------------------------------- details pane / job page
  function section(text, start, ends) {
    const i = text.indexOf(start);
    if (i < 0) return "";
    let j = text.length;
    for (const e of ends) { const k = text.indexOf(e, i + start.length); if (k > 0 && k < j) j = k; }
    return text.slice(i + start.length, j).trim();
  }
  function parseDetail() {
    const root = document.querySelector("[data-hook='right-content']") || document.querySelector("main") || document.body;
    const id = idFromPath();
    if (!id) return null;
    const title = txt(root.querySelector("h1")) || txt(document.querySelector("h1:not(:first-of-type)"));
    if (!title || /^jobs$/i.test(title)) return null;
    const t = root.innerText || "";
    const head = t.slice(0, 600);
    const empLink = [...root.querySelectorAll("a[href]")].find((a) => /\/(e|employers)\/\d+/.test(new URL(a.href, location.href).pathname) && txt(a));
    const employer = txt(empLink) || lines(root)[0] || "";
    const glance = section(t, "At a glance", ["Job description", "What they're looking for", "About the employer"]);
    const gl = glance.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    const description = section(t, "Job description", ["What they're looking for", "About the employer", "Similar Jobs"]).replace(/\n?\.\.\.\s*\n?More\s*$/, "").slice(0, 8000);
    const quals = [...root.querySelectorAll("[data-hook='qualification-pill']")].map(txt).filter(Boolean);
    const applyBtn = [...root.querySelectorAll("button, a")].map(txt).find((s) => /^apply/i.test(s)) || "";
    const deadlineText = (head.match(/apply by[^\n∙·|]*/i) || [""])[0];
    return {
      hsId: id, title, employer,
      pay: gl.find((l) => /\$/.test(l)) || "",
      mode: gl.find((l) => /remote|onsite|on-site|hybrid|in person/i.test(l)) || "",
      location: ((gl.find((l) => /based in|remote|hybrid/i.test(l)) || "").match(/based in (.+)$/i) || [])[1] || "",
      type: gl.find((l) => TYPE_RE.test(l)) || "",
      workAuth: gl.find((l) => /authori[sz]ation|sponsor|citizen/i.test(l)) || "",
      glance: gl.join(" | "),
      deadlineText, description, quals,
      applyType: /externally/i.test(applyBtn) ? "external" : applyBtn ? "handshake" : "",
      url: jobUrl(id), source: "detail"
    };
  }

  // ---------------------------------------------------------------- the JobPilot bar
  let bar, lastSeen = "";
  function ensureBar() {
    if (bar && document.contains(bar)) return bar;
    bar = document.createElement("div");
    bar.id = "jps-hs-bar";
    bar.innerHTML = `<b>JobPilot</b><button data-a="one">＋ Queue this job</button><button data-a="all">＋ Save page to Found</button><span class="st"></span><button data-a="x" title="Hide until reload">×</button>`;
    document.documentElement.appendChild(bar);
    bar.addEventListener("click", async (e) => {
      const a = e.target.closest("button") && e.target.closest("button").dataset.a;
      if (!a) return;
      if (a === "x") { bar.remove(); window.__JPS_HS.hidden = true; return; }
      if (a === "one") {
        const d = parseDetail();
        if (!d) return status("Open a job first, then click this.");
        const r = await send({ type: "hs.import", jobs: [d], queue: true });
        status(r.error ? "Reload JobPilot in chrome://extensions" : r.queued ? `Added to your queue as #${r.queuedN}.` : r.dup ? `Already in your queue (#${r.dup}).` : "Saved.");
      }
      if (a === "all") {
        const list = cards(); const d = parseDetail();
        if (d) { const c = list.find((x) => x.hsId === d.hsId); if (c) Object.assign(c, { ...d, source: "detail" }); else list.push(d); }
        if (!list.length) return status("No job results on this page.");
        const r = await send({ type: "hs.import", jobs: list });
        status(r.error ? "Reload JobPilot in chrome://extensions" : `Saved ${r.added} new, ${r.updated} updated${r.dupes ? ", " + r.dupes + " already queued" : ""}. See Find jobs in the dashboard.`);
      }
    });
    return bar;
  }
  function status(t) { const s = ensureBar().querySelector(".st"); s.textContent = t; }

  // Remember the details of jobs you open, so Found has deadlines and descriptions without extra clicks.
  let timer;
  function onChange() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!/joinhandshake\.com$/.test(location.hostname)) return;
      const onJobs = /\/(job-search|jobs|stu\/jobs|stu\/postings)/.test(location.pathname);
      if (onJobs && !window.__JPS_HS.hidden) ensureBar();
      const d = parseDetail();
      if (d && d.hsId + d.title !== lastSeen && (d.description || d.glance)) {
        lastSeen = d.hsId + d.title;
        await send({ type: "hs.import", jobs: [d], passive: true });
      }
    }, 1200);
  }
  new MutationObserver(onChange).observe(document.documentElement, { childList: true, subtree: true });
  onChange();

  window.__JPS_HS = { cards, parseDetail, hidden: false };
})();
