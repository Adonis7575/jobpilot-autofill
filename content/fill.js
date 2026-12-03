/* JobPilot autofill engine. Injected only when you click "Fill this page".
 * Rules it never breaks: no submit clicks, no passwords, no consent/attestation boxes,
 * no guessing eligibility, EEO, GPA or pay — those fill only from answers you saved yourself. */
(() => {
  const VERSION = 3;
  // Reuse a copy already on this page only if it is this exact version and still connected.
  // After the extension is reloaded or updated, an old copy can't reach it anymore, so replace it.
  if (window.__JPS && window.__JPS.version === VERSION && window.__JPS.alive && window.__JPS.alive()) return;
  const oldPanel = document.getElementById("jps-panel");
  if (oldPanel) oldPanel.remove();

  const isTop = window.top === window;
  const send = (m) => new Promise((r) => {
    try { chrome.runtime.sendMessage(m, (x) => r(x)); } catch (e) { r({ error: String(e) }); }
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || "").toLowerCase().replace(/[* :]/g, " ").replace(/\s+/g, " ").trim();
  const txt = (el) => (el ? (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim() : "");

  // ------------------------------------------------------------------ labels
  // Elements inside web components (SuccessFactors / UI5, some Workday widgets) live in shadow roots.
  const byId = (el, id) => { const r = el.getRootNode && el.getRootNode(); return (r && r.getElementById && r.getElementById(id)) || document.getElementById(id); };
  const hostOf = (el) => { const r = el.getRootNode && el.getRootNode(); return r && r.host ? r.host : null; };
  function deepAll(selector, root = document, out = []) {
    out.push(...root.querySelectorAll(selector));
    for (const n of root.querySelectorAll("*")) if (n.shadowRoot) deepAll(selector, n.shadowRoot, out);
    return out;
  }

  function questionFor(el) {
    const parts = [];
    const lb = el.getAttribute("aria-labelledby");
    if (lb) parts.push(lb.split(/\s+/).map((id) => txt(byId(el, id))).join(" "));
    if (el.labels && el.labels.length && !["radio", "checkbox"].includes(el.type)) parts.push([...el.labels].map(txt).join(" "));
    if (el.getAttribute("aria-label")) parts.push(el.getAttribute("aria-label"));
    if (!parts.join("").trim() && !["radio", "checkbox"].includes(el.type)) {
      const wrap = el.closest("label");
      if (wrap) parts.push(txt(wrap));
    }
    if (["radio", "checkbox"].includes(el.type) || !parts.join("").trim()) {
      const fs = el.closest("fieldset");
      const legend = fs && fs.querySelector("legend");
      if (legend) parts.push(txt(legend));
      const wd = el.closest('[data-automation-id^="formField"], [data-automation-id*="Question"]');
      if (wd && !parts.join("").trim()) { const l = wd.querySelector("label, legend, [data-automation-id='richText']"); if (l) parts.push(txt(l)); }
      if (!parts.join("").trim()) parts.push(precedingText(el));
    }
    // an input inside a web component: the label belongs to the component itself
    const host = hostOf(el);
    if (!parts.join("").trim() && host) {
      const r = host.getRootNode();
      const lab = host.id && r.querySelector && r.querySelector(`label[for="${CSS.escape(host.id)}"], [for="${CSS.escape(host.id)}"]`);
      if (lab) parts.push(txt(lab));
      else if (host.getAttribute("aria-label") || host.getAttribute("accessible-name")) parts.push(host.getAttribute("aria-label") || host.getAttribute("accessible-name"));
      else parts.push(questionFor(host).q);
    }
    if (!parts.join("").trim() && el.placeholder) parts.push(el.placeholder);
    if (!parts.join("").trim() && el.isContentEditable) parts.push(el.getAttribute("aria-label") || el.getAttribute("data-placeholder") || "");
    const q = parts.join(" ").replace(/\s*\(optional\)\s*/gi, " ").replace(/\s+/g, " ").trim();
    const hints = [el.name, el.id, el.getAttribute("data-automation-id"), el.getAttribute("autocomplete"), el.placeholder].filter(Boolean).join(" ");
    return { q, hint: hints };
  }

  // Walk up from the field; at each level take the nearest earlier sibling that holds text but no inputs.
  function precedingText(el) {
    let node = el;
    const group = el.name ? Math.max(1, document.getElementsByName(el.name).length) : 1;
    for (let i = 0; i < 6 && node && (node.parentElement || hostOf(node)); i++, node = node.parentElement || hostOf(node)) {
      // stop once we climb out of this field's own container
      if (i > 0 && node.querySelectorAll("input:not([type=hidden]), select, textarea").length > group) break;
      let sib = node.previousElementSibling;
      while (sib) {
        if (!sib.querySelector("input, select, textarea") && !["SCRIPT", "STYLE", "BUTTON"].includes(sib.tagName)) {
          const t = txt(sib);
          if (t.length > 1 && t.length < 600) return t;
        }
        sib = sib.previousElementSibling;
      }
    }
    return "";
  }

  function optionLabel(input) {
    if (input.labels && input.labels.length) return txt(input.labels[0]);
    const wrap = input.closest("label");
    if (wrap) return txt(wrap);
    const lb = input.getAttribute("aria-labelledby");
    if (lb) return lb.split(/\s+/).map((id) => txt(document.getElementById(id))).join(" ");
    return input.getAttribute("aria-label") || input.value || "";
  }

  // ------------------------------------------------------------------ setting values
  function setNative(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    el.focus({ preventScroll: true });
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true, composed: true }));
  }
  function setText(el, value) {
    if (!el.isContentEditable) return setNative(el, value);
    el.focus({ preventScroll: true });
    try { document.execCommand("selectAll", false, null); document.execCommand("insertText", false, value); } catch (e) {}
    if ((el.innerText || "").trim() !== String(value).trim()) el.innerText = value;     // editors that ignore execCommand
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: value }));
  }
  const fieldValue = (el) => (el.isContentEditable ? el.innerText || "" : el.value || "");

  const YES = /^(yes|y|true)\b/i, NO = /^(no|n|false)\b/i;
  function pickOption(options, want) {
    // options: [{text, ref}], want: string or {yes:true/false}
    const key = (x) => norm(x).replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim();
    const items = options.map((o) => ({ ...o, n: key(o.text) })).filter((o) => o.n && !/^(select|choose|please select|--)/.test(o.n));
    if (want && typeof want === "object" && "yes" in want) {
      return items.find((o) => (want.yes ? YES : NO).test(o.n)) || null;
    }
    const w = key(String(want));
    if (!w) return null;
    const syn = {
      "new mexico": ["nm"], "united states": ["usa", "us", "united states of america", "u.s."], "bachelor of science": ["bachelor", "bachelor's", "bs", "b.s."],
      "computer science": ["computer science", "cs"], "december": ["dec", "12"], "mobile": ["cell", "mobile"]
    };
    return items.find((o) => o.n === w)
      || items.find((o) => o.n.startsWith(w) || w.startsWith(o.n) && o.n.length > 3)
      || items.find((o) => o.n.includes(w))
      || items.find((o) => (syn[w] || []).some((s) => o.n === s || o.n.startsWith(s + " ") || o.n.startsWith(s + "'") || o.n.includes(s + " degree")))
      || (w.length > 5 ? items.find((o) => w.includes(o.n) && o.n.length > 4) : null)
      || null;
  }

  function setSelect(el, want) {
    const opts = [...el.options].map((o) => ({ text: o.text || o.value, ref: o }));
    const hit = pickOption(opts, want);
    if (!hit) return false;
    setNative(el, hit.ref.value);
    return true;
  }

  async function setCombobox(el, want) {
    // react-select / Workday style: type, then click the matching option in the listbox.
    const value = typeof want === "object" ? (want.yes ? "Yes" : "No") : String(want);
    try {
      if (el.tagName === "INPUT") setNative(el, value); else el.click();
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      await sleep(350);
      const opts = [...document.querySelectorAll('[role="option"], [data-automation-id="promptOption"], .select__option')]
        .filter((o) => o.offsetParent !== null).map((o) => ({ text: txt(o), ref: o }));
      const hit = pickOption(opts, want);
      if (hit) { hit.ref.scrollIntoView({ block: "nearest" }); hit.ref.click(); await sleep(120); return true; }
      if (el.tagName === "INPUT") setNative(el, "");
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    } catch (e) {}
    return false;
  }

  function setRadioGroup(inputs, want) {
    const opts = inputs.map((i) => ({ text: optionLabel(i), ref: i }));
    const hit = pickOption(opts, want);
    if (!hit) return false;
    if (!hit.ref.checked) hit.ref.click();
    return true;
  }

  async function setFile(el, kind) {
    const f = await send({ type: "file", kind });
    if (!f || !f.b64) return false;
    const bin = atob(f.b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], f.name, { type: f.mime || "application/pdf" });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.files = dt.files;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return f.name;
  }

  // ------------------------------------------------------------------ rules
  // kind: never = red, never touched | you = fills only from your saved answer, else red
  //       fill = from profile | essay = answer bank, blue | file = upload
  const P = (k) => (c) => c.profile[k];
  const yn = (k, yesWhen) => (c) => { const v = c.profile[k]; if (!v) return ""; return { yes: yesWhen(v) }; };

  const RULES = [
    { id: "password", kind: "never", why: "password", test: (q, el) => el.type === "password" || /password|passcode/.test(q) },
    { id: "govid", kind: "never", why: "government ID", test: (q) => /social security|\bssn\b|passport number|driver'?s licen|national id|date of birth|birth ?date|\bdob\b|routing number|bank account|account number|credit card|card number|\bcvv\b/.test(q) },
    { id: "consent", kind: "never", why: "consent or attestation (you tick these)", test: (q) => /\bi (agree|certify|acknowledge|consent|confirm|attest|understand|have read)|terms (and|&) conditions|terms of (use|service)|privacy (policy|notice|statement)|\bconsent\b|acknowledg|\battest|certify that|electronic signature|\bsignature\b|arbitration|by (checking|clicking|submitting)|(ai|artificial intelligence)[- ](tool|generated|assist)|accurate (and|&) complete/.test(q) },
    { id: "criminal", kind: "never", why: "background question", test: (q) => /convicted|felony|misdemeanor|criminal|arrest/.test(q) },
    { id: "prior", kind: "never", why: "prior employment / relatives", test: (q) => /(previously|ever) (been )?(employed|worked|applied)|former (employee|intern)|relative|family member|related to (an|any) (employee|current)|non-?compete|non-?solicit/.test(q) },

    { id: "us_person", kind: "you", key: "us_person", test: (q) => /u\.?s\.? person|export control|\bitar\b|deemed export/.test(q), val: yn("us_person", (v) => /^yes/i.test(v)) },
    { id: "sponsorship", kind: "you", key: "sponsorship", test: (q) => /sponsor|\bvisa\b|h-?1b|immigration status/.test(q), val: yn("sponsorship", (v) => /^yes/i.test(v)) },
    { id: "work_auth", kind: "you", key: "work_auth", test: (q) => /authori[sz]ed to work|eligible to work|work authori[sz]ation|right to work|legally (able|permitted) to work/.test(q), val: yn("work_auth", (v) => /^yes/i.test(v)) },
    { id: "citizenship", kind: "you", key: "citizenship", test: (q) => /citizen/.test(q),
      val: (c, q, isYN) => { const v = c.profile.citizenship; if (!v) return ""; if (isYN) return { yes: /permanent resident|green card/.test(q) ? /permanent/i.test(v) || /citizen/i.test(v) && /or/.test(q) : /^u\.?s\.? citizen/i.test(v) }; return v; } },
    { id: "clearance", kind: "you", key: "clearance", test: (q) => /clearance/.test(q),
      val: (c, q, isYN) => { const v = c.profile.clearance; if (!v) return ""; if (isYN) return { yes: /(able|eligible|willing).*(obtain|get)|obtain/.test(q) ? /eligible|active/i.test(v) : /active/i.test(v) }; return v; } },
    { id: "relocate", kind: "you", key: "relocate", test: (q) => /relocat/.test(q), val: (c, q, isYN) => { const v = c.profile.relocate; if (!v) return ""; return isYN ? (/^depends/i.test(v) ? "" : { yes: /^yes/i.test(v) }) : v; } },
    { id: "age18", kind: "you", key: "age18", test: (q) => /18 years|at least 18|age of 18|over 18/.test(q), val: yn("age18", (v) => /^yes/i.test(v)) },
    { id: "pay", kind: "you", key: "pay", test: (q) => /salary|compensation|pay (rate|expectation|requirement)|desired (pay|wage|rate)|hourly rate|expected (pay|wage|rate)|rate of pay/.test(q), val: P("pay") },
    { id: "start", kind: "you", key: "start_date", test: (q) => /start date|available to start|earliest (start|available|date)|availability (date|to start)|when (can|could) you (start|begin)|date available/.test(q), val: P("start_date") },
    { id: "end", kind: "you", key: "end_date", test: (q) => /\bend date\b(?!.*(school|education|degree))|available until|through what date|last day available/.test(q), val: P("end_date") },
    { id: "gpa", kind: "you", key: "gpa", test: (q) => /\bgpa\b|grade point/.test(q), val: P("gpa") },
    { id: "enrolled", kind: "you", key: "enrolled_after", test: (q) => /currently enrolled|will you be enrolled|returning (to school|student)|continuing (student|enrollment)|enrolled (in|as) a (degree|student)/.test(q), val: yn("enrolled_after", (v) => /^yes/i.test(v)) },
    { id: "hispanic", kind: "you", key: "hispanic", test: (q) => /hispanic|latino|latinx/.test(q), val: P("hispanic") },
    { id: "gender", kind: "you", key: "gender", test: (q) => /\bgender\b|\bsex\b/.test(q) && !/pronoun|orientation/.test(q), val: P("gender") },
    { id: "race", kind: "you", key: "race", test: (q) => /\brace\b|ethnicit/.test(q), val: P("race") },
    { id: "veteran", kind: "you", key: "veteran", test: (q) => /veteran|military service|armed forces/.test(q), val: P("veteran") },
    { id: "disability", kind: "you", key: "disability", test: (q) => /disabilit/.test(q), val: P("disability") },
    { id: "reference", kind: "you", key: "ref1", test: (q) => /\breferences?\b/.test(q) && !/how did you|referr/.test(q), val: (c) => [c.profile.ref1, c.profile.ref2, c.profile.ref3].filter(Boolean).join("\n") },
    { id: "pronoun", kind: "skip", test: (q) => /pronoun|orientation/.test(q) },

    { id: "resume_file", kind: "file", test: (q, el) => el.type === "file" && /resume|résumé|\bcv\b|curriculum/.test(q) },
    { id: "transcript_file", kind: "file", test: (q, el) => el.type === "file" && /transcript/.test(q) },
    { id: "other_file", kind: "check", why: "file upload (attach yourself)", test: (q, el) => el.type === "file" },

    { id: "cover_letter", kind: "essay", test: (q, el) => /cover letter/.test(q) && (el.tagName === "TEXTAREA" || el.isContentEditable) },
    { id: "email", kind: "fill", test: (q, el) => el.type === "email" || /e-?mail/.test(q), val: P("email") },
    { id: "phone_type", kind: "fill", test: (q) => /(phone|device) type|type of phone/.test(q), val: () => "Mobile" },
    { id: "phone_cc", kind: "fill", test: (q) => /country (phone )?code|dialing code/.test(q), val: () => "United States" },
    { id: "phone", kind: "fill", test: (q, el) => el.type === "tel" || /phone|mobile|\bcell\b/.test(q), val: P("phone") },
    { id: "preferred", kind: "fill", test: (q) => /preferred (first )?name|nick ?name|goes by|name you prefer/.test(q), val: P("preferred_name") },
    { id: "middle", kind: "skip", test: (q) => /middle/.test(q) },
    { id: "ref_name", kind: "skip", test: (q) => /(company|employer|school|university|reference|emergency|contact|referr\w*|manager|supervisor) name/.test(q) && !/first|last/.test(q) },
    { id: "first", kind: "fill", test: (q) => /(first|given|legal first) name|^first$|firstname|fname\b/.test(q), val: P("first_name") },
    { id: "last", kind: "fill", test: (q) => /(last|family) name|surname|^last$|lastname|lname\b/.test(q), val: P("last_name") },
    { id: "full", kind: "fill", test: (q) => /^(full |your |legal |candidate )?name$|full name|legal name|^name\b/.test(q) && !/school|university|college|company|employer|reference|contact|organization/.test(q), val: (c) => c.profile.first_name + " " + c.profile.last_name },
    { id: "linkedin", kind: "fill", test: (q) => /linked ?in/.test(q), val: P("linkedin") },
    { id: "github", kind: "fill", test: (q) => /github|git hub/.test(q), val: P("github") },
    { id: "portfolio", kind: "fill", test: (q) => /portfolio|website|personal (site|url|page)|other (url|link|website)|^url$|web ?site/.test(q) && !/twitter|facebook|instagram/.test(q), val: P("portfolio") },
    { id: "social", kind: "skip", test: (q) => /twitter|facebook|instagram|tiktok/.test(q) },
    { id: "address2", kind: "skip", test: (q) => /address (line )?2|apt|suite|unit number/.test(q) },
    { id: "address1", kind: "fill", test: (q) => /address (line )?1|street|^address$|mailing address|home address|current address/.test(q), val: P("address1") },
    { id: "zip", kind: "fill", test: (q) => /\bzip|postal/.test(q), val: P("zip") },
    { id: "location", kind: "fill", test: (q) => /^location|current location|city,? state|where are you (located|based)/.test(q), val: (c) => c.profile.city + ", " + c.profile.state_abbr },
    { id: "city", kind: "fill", test: (q) => /^city$|\bcity\b(?!.*state)/.test(q) && !/citizen/.test(q), val: P("city") },
    { id: "state", kind: "fill", test: (q) => /\bstate\b|province|region/.test(q) && !/united states|statement/.test(q), val: P("state") },
    { id: "country", kind: "fill", test: (q) => /\bcountry\b/.test(q), val: P("country") },
    { id: "high_school", kind: "skip", test: (q) => /high school|secondary school/.test(q) },
    { id: "school", kind: "fill", test: (q) => /school|university|college|institution|^education$/.test(q) && !/(graduat|gpa|major|degree|year|date|month)/.test(q), val: P("school") },
    { id: "degree", kind: "fill", test: (q) => /degree|level of education|education level|highest level/.test(q) && !/(graduat|date|year|month)/.test(q), val: P("degree") },
    { id: "major", kind: "fill", test: (q) => /major|discipline|field of study|area of study|program of study|concentration|course of study/.test(q), val: (c, q) => (/concentration|minor/.test(q) ? c.profile.concentration : c.profile.major) },
    { id: "grad_month", kind: "fill", test: (q) => /(graduat|completion).*month|month.*(graduat|completion)/.test(q), val: P("grad_month") },
    { id: "grad_year", kind: "fill", test: (q) => /(graduat|completion|class).*year|year.*(graduat|completion)/.test(q), val: P("grad_year") },
    { id: "grad", kind: "fill", test: (q) => /graduat|completion date|expected (grad|completion)|degree (end|completion)/.test(q),
      val: (c, q, isYN, el) => (/mm|\/|\d/.test(norm(el && el.placeholder)) ? "12/2026" : c.profile.grad_month + " " + c.profile.grad_year) },
    { id: "cur_company", kind: "fill", test: (q) => /current (company|employer)|most recent (company|employer)|employer$/.test(q), val: P("current_company") },
    { id: "cur_title", kind: "fill", test: (q) => /current (job )?title|job title|position title|most recent (title|position)|^title$/.test(q), val: P("current_title") },
    { id: "years", kind: "check", why: "years of experience (suggested 3, confirm)", test: (q) => /years of (relevant |professional |work )?experience/.test(q), val: P("years_experience") },
    { id: "source", kind: "fill", test: (q) => /how did you (hear|learn|find)|where did you (hear|find|learn)|^source$|referral source|job source/.test(q), val: P("source") },
    { id: "languages", kind: "fill", test: (q) => /languages? (do you )?speak|languages?$|other languages/.test(q),
      val: (c) => c.profile.languages || "" },
    { id: "skills", kind: "fill", test: (q, el) => /^skills|key skills|technical skills|list your skills/.test(q) && el.tagName === "TEXTAREA", val: (c) => c.skills.join(", ") },
    { id: "essay", kind: "essay", test: (q, el) => el.tagName === "TEXTAREA" || el.isContentEditable || (q.length > 45 && /\?|describe|explain|tell us|share/.test(q)) }
  ];

  const ANSWER_MATCH = [];
  function initAnswerMatch(ctx) {
    ANSWER_MATCH.length = 0;
    for (const [k, a] of Object.entries(ctx.answerMeta)) ANSWER_MATCH.push({ key: k, re: a.match.map((m) => new RegExp(m, "i")) });
  }

  function limitFor(el, q) {
    const ml = parseInt(el.getAttribute("maxlength") || "0", 10);
    if (ml > 0 && ml < 100000) return ml;
    const m = q.match(/(\d[\d,]{1,6})\s*(characters|character|chars)/);
    if (m) return parseInt(m[1].replace(/,/g, ""), 10);
    const w = q.match(/(\d{2,4})\s*words/);
    if (w) return parseInt(w[1], 10) * 6;
    return 0;
  }

  function clampText(t, limit) {
    if (!limit || t.length <= limit) return t;
    const cut = t.slice(0, limit);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"));
    return end > limit * 0.6 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + ".";
  }

  function answerFor(ctx, q, limit) {
    const job = ctx.job;
    const fill = (t) => (job ? t.replace(/\{company\}/g, job.employer).replace(/\{role\}/g, job.roleShort) : t.replace(/\{company\}/g, "your team").replace(/\{role\}/g, "this"));
    if (/cover letter/.test(q)) return ctx.coverLetter && ctx.coverLetter.trim() ? { key: "cover", text: fill(ctx.coverLetter) } : null;
    for (const m of ANSWER_MATCH) {
      if (m.re.some((r) => r.test(q))) {
        const a = ctx.answers[m.key];
        if (!a || !String(a.long || a.short || "").trim()) return null;   // no answer written yet: leave it open
        const long = fill(a.long || a.short);
        const text = !limit || long.length <= limit ? long : clampText(fill(a.short), limit);
        return { key: m.key, text, approved: a.approved };
      }
    }
    return null;
  }

  // ------------------------------------------------------------------ learned answers (self-improving memory)
  const STOP = new Set("a an the of to for and or in on at is are be been you your yours do does did have has had with this that these what which how will would could should please if any as by from our we us it its can may about there their than then so not any using use used currently ever please following below select one apply all don doesn didn won isn aren wouldn".split(" "));
  // light stemming so "locations / location", "preferred / prefer", "using / use" match
  const stem = (w) => (w.length > 5 && w.endsWith("ing") && !w.endsWith("thing") ? w.slice(0, -3) : w.length > 4 && w.endsWith("ed") ? w.slice(0, -2) : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
  const NEG = /\b(not|never|no longer|don'?t|doesn'?t|do not|does not|cannot|can'?t|won'?t|without|unable)\b/i;
  const tokens = (q, drop) => {
    const d = new Set(drop || []);
    return [...new Set(norm(q).replace(/[^a-z0-9 ]/g, " ").split(" ").filter((w) => w.length > 1 && !STOP.has(w) && !d.has(w)))];
  };
  const employerTokens = (name) => (name ? tokens(name) : []);
  function similarity(a, b) {
    const A = new Set(a), B = new Set(b);
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    const uni = A.size + B.size - inter;
    if (!uni) return 0;
    // one wording fully inside the other ("experience with Tableau" vs "years of experience using Tableau") still counts
    const contain = Math.min(A.size, B.size) >= 2 ? inter / Math.min(A.size, B.size) * 0.9 : 0;
    return Math.max(inter / uni, contain);
  }
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function templatize(text, job) {
    if (!job || typeof text !== "string") return text;
    let t = text;
    if (job.roleShort) t = t.replace(new RegExp(escRe(job.roleShort), "gi"), "{role}");
    if (job.employer) t = t.replace(new RegExp(escRe(job.employer), "gi"), "{company}");
    return t;
  }
  const untemplatize = (text, job) => (typeof text === "string" ? text.replace(/\{company\}/g, job ? job.employer : "your company").replace(/\{role\}/g, job ? job.roleShort : "this role") : text);

  const filledBy = new WeakMap();   // element -> {source, text}  (what JobPilot put there)
  const usedLearned = new Set();

  // Best saved answer for this question. sure = fill it; not sure = offer it with a "Use" button.
  function learnedFor(ctx, it, opts = {}) {
    if (!ctx.learned || !ctx.learned.length) return null;
    const drop = employerTokens(ctx.job && ctx.job.employer);
    const t = tokens(it.q || it.hint, drop).map(stem);
    if (t.length < 1) return null;
    const neg = NEG.test(it.q || "");
    const isText = it.kind === "textarea" || it.kind === "input";
    let best = null, bestScore = 0;
    for (const e of ctx.learned) {
      if (e.enabled === false) continue;
      if (!!opts.overrideOnly !== !!e.override) continue;     // corrections only replace Profile fills
      if (isText !== (e.kind === "text")) continue;          // a typed answer can't fill a dropdown and vice versa
      if ((e.neg != null ? !!e.neg : NEG.test(e.q || "")) !== neg) continue;   // "do you NOT…" never matches "do you…"
      const sc = similarity(t, (e.toks || []).map(stem));
      if (sc > bestScore) { best = e; bestScore = sc; }
    }
    if (!best) return null;
    const need = t.length <= 2 ? 0.99 : 0.7;                  // short labels must match exactly
    if (bestScore >= need) return { entry: best, score: bestScore, sure: true };
    if (!opts.overrideOnly && t.length >= 3 && bestScore >= 0.5) return { entry: best, score: bestScore, sure: false };
    return null;
  }

  async function applyLearned(ctx, it, entry) {
    const el = it.el || it.inputs[0];
    const a = entry.kind === "text" ? untemplatize(entry.a, ctx.job) : entry.a;
    let ok = false;
    try {
      if (it.inputs && it.kind === "checkbox") {
        const want = Array.isArray(a) ? a : [a];
        for (const w of want) { const hit = pickOption(it.inputs.map((i) => ({ text: optionLabel(i), ref: i })), w); if (hit && !hit.ref.checked) { hit.ref.click(); ok = true; } }
      } else if (it.inputs) ok = setRadioGroup(it.inputs, a);
      else if (it.kind === "select") ok = setSelect(el, a);
      else if (it.kind === "combo") ok = await setCombobox(el, a);
      else {
        const limit = limitFor(el, it.q);
        const text = clampText(String(a), limit);
        setText(el, text); filledBy.set(el, { source: "learned", text: fieldValue(el) }); ok = true;
      }
    } catch (e) { ok = false; }
    if (ok) usedLearned.add(entry.id);
    return ok;
  }

  // Read what is in a field right now, as text you could type or pick again.
  function currentValue(it) {
    if (it.inputs) {
      const on = it.inputs.filter((i) => i.checked).map((i) => optionLabel(i).trim()).filter(Boolean);
      if (!on.length) return null;
      return it.kind === "checkbox" && it.inputs.length > 1 ? { kind: "multi", a: on } : { kind: "choice", a: on[0] };
    }
    if (it.kind === "select") {
      const o = it.el.options[it.el.selectedIndex];
      if (!o || isEmpty(it)) return null;
      return { kind: "choice", a: (o.text || o.value).trim() };
    }
    if (it.kind === "combo" && it.el.tagName !== "INPUT") {
      const v = txt(it.el);
      return !v || /^(select|choose)/i.test(v) ? null : { kind: "choice", a: v };
    }
    const v = String(fieldValue(it.el)).trim();
    return v ? { kind: it.kind === "combo" ? "choice" : "text", a: v.slice(0, 5000) } : null;
  }

  // Profile keys that a direct answer can fill in for you (only when Profile is still blank).
  // Profile fields whose value never changes per form, so a one-off edit isn't learned as a rule
  const NO_OVERRIDE = new Set(["first", "last", "full", "preferred", "email", "phone", "address1", "city", "state", "zip", "country", "linkedin", "github", "portfolio", "middle"]);
  const PROFILE_FROM = { work_auth: "yn", sponsorship: "yn", us_person: "yn", age18: "yn", relocate: "yn", enrolled_after: "yn",
    start_date: "text", end_date: "text", pay: "text", gpa: "text", gender: "any", hispanic: "any", race: "any", veteran: "any", disability: "any" };

  // Snapshot answers you gave on this page so next time they fill themselves.
  // What this page already sent, per field: only new or changed answers are sent again, so an older tab
  // that loses focus can't overwrite an answer you corrected somewhere else.
  const sentVal = new WeakMap();
  async function capture(reason) {
    if (!window.__JPS.ctx) return { saved: 0 };
    const ctx = window.__JPS.ctx;
    const entries = [], sentEls = [];
    for (const it of collect()) {
      const el = it.el || it.inputs[0];
      if (it.kind === "checkbox" && it.inputs.length === 1) continue;           // lone boxes are consent-style; never learned
      if (el.type === "file" || el.type === "password" || el.type === "email" || el.type === "tel") continue;
      const q = it.q || it.hint;
      if (!q || q.length < 3) continue;
      const rule = RULES.find((r) => r.test(q, el) || (r.kind !== "essay" && r.kind !== "never" && r.test(it.hint, el)));
      if (rule && (rule.kind === "never" || rule.kind === "file" || rule.kind === "skip")) continue;
      const v = currentValue(it);
      if (!v) continue;
      const key = JSON.stringify(v.a);
      if (sentVal.get(el) === key) continue;
      sentEls.push([el, key]);
      const mine = filledBy.get(el);
      if (rule && rule.kind === "fill") {
        // you changed something JobPilot filled from Profile (not your name or contact info): remember the correction
        if (NO_OVERRIDE.has(rule.id) || !mine || mine.source !== "profile" || mine.val === JSON.stringify(v.a)) continue;
        entries.push({ q: templatize(it.q || it.hint, ctx.job).slice(0, 300), toks: tokens(q, employerTokens(ctx.job && ctx.job.employer)).map(stem),
          kind: v.kind, a: v.kind === "text" ? templatize(v.a, ctx.job) : v.a, source: "you", override: true, neg: NEG.test(q), bankable: true });
        continue;
      }
      if (mine && v.kind === "text" && mine.text === v.a && mine.source !== "ai") continue;  // untouched starter/learned text: nothing new
      const profileKey = rule && rule.kind === "you" && PROFILE_FROM[rule.key] ? rule.key : null;
      const yn = typeof v.a === "string" && /^(yes|no)\b/i.test(v.a);
      const toProfile = profileKey && (PROFILE_FROM[profileKey] !== "yn" || yn) ? { key: profileKey, value: yn ? (/^yes/i.test(v.a) ? "Yes" : "No") : v.a } : null;
      entries.push({
        q: templatize(it.q || it.hint, ctx.job).slice(0, 300),
        toks: tokens(q, employerTokens(ctx.job && ctx.job.employer)).map(stem),
        neg: NEG.test(q),
        kind: v.kind,
        a: v.kind === "text" ? templatize(v.a, ctx.job) : v.a,
        source: mine && mine.source === "ai" && mine.text === v.a ? "ai" : "you",
        essay: it.kind === "textarea",
        profile: toProfile,
        bankable: !profileKey   // eligibility/EEO answers live in Profile, not the bank
      });
    }
    if (!entries.length && !usedLearned.size) return { saved: 0 };
    const res = await send({ type: "learn", entries, used: [...usedLearned], employer: ctx.job ? ctx.job.employer : "", url: location.href, reason });
    usedLearned.clear();
    if (res && !res.error) for (const [el, key] of sentEls) sentVal.set(el, key);
    if (res && (res.added || res.updated || res.profile)) {
      const bits = [];
      if (res.added) bits.push(res.added + " new answer" + (res.added === 1 ? "" : "s"));
      if (res.updated) bits.push(res.updated + " updated");
      if (res.profile) bits.push(res.profile + " Profile answer" + (res.profile === 1 ? "" : "s"));
      setPanelStatus("Learned: " + bits.join(", ") + ". They fill in automatically next time.");
    }
    return res || { saved: 0 };
  }

  let captureHooked = false;
  function hookCapture() {
    if (captureHooked) return;
    captureHooked = true;
    let last = 0;
    const go = (why) => { const now = Date.now(); if (now - last < 1500) return; last = now; capture(why); };
    // Next / Continue / Save / Submit on multi-page forms: save what you typed before the page changes.
    document.addEventListener("click", (e) => {
      const b = e.target.closest("button, input[type=submit], input[type=button], a[role=button], [role=button]");
      if (!b || b.closest("#jps-panel")) return;
      const label = (b.innerText || b.value || b.getAttribute("aria-label") || "").trim();
      if (/^(next|continue|save( and continue)?|save & continue|submit|submit application|review|apply|finish|send application)\b/i.test(label)) go("button:" + label.slice(0, 30));
    }, true);
    document.addEventListener("submit", () => go("form-submit"), true);
    // save each answer a few seconds after you give it, so nothing is lost if the page changes some other way
    let soon;
    const later = (e) => {
      const t = e.target;
      if (!t || !t.closest || t.closest("#jps-panel, #jps-hs-bar")) return;
      if (!/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && !t.isContentEditable) return;
      if (t.type === "password") return;
      clearTimeout(soon); soon = setTimeout(() => capture("answered"), 2500);
    };
    document.addEventListener("change", later, true);
    document.addEventListener("focusout", later, true);
    window.addEventListener("pagehide", () => go("pagehide"));
  }

  // ------------------------------------------------------------------ collect
  function visible(el) {
    if (el.type === "file") return true;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return (r.width > 0 || r.height > 0) && cs.visibility !== "hidden" && cs.display !== "none";
  }

  function collect() {
    const els = deepAll("input, textarea, select, [role='combobox'], button[aria-haspopup='listbox'], [contenteditable='true'], [contenteditable='']")
      .filter((el) => !el.closest("#jps-panel, #jps-hs-bar") && !el.disabled && !el.readOnly && !(el.isContentEditable && el.parentElement && el.parentElement.isContentEditable))
      .filter((el) => !["hidden", "submit", "button", "image", "reset", "search"].includes(el.type) || el.tagName === "BUTTON")
      .filter(visible);
    const items = [], groups = new Map();
    for (const el of els) {
      if (el.tagName === "INPUT" && el.getAttribute("role") === "combobox" && el.closest("[role='combobox']") !== el && el.closest("[role='combobox']")) continue;
      if (el.type === "radio" || el.type === "checkbox") {
        const name = el.name || (el.closest("fieldset, [role='radiogroup'], [role='group']") || el.parentElement).outerHTML.length + ":" + questionFor(el).q;
        const key = el.type + ":" + name;
        if (!groups.has(key)) { groups.set(key, { kind: el.type, inputs: [] }); items.push(groups.get(key)); }
        groups.get(key).inputs.push(el);
      } else {
        items.push({ kind: el.tagName === "SELECT" ? "select" : el.tagName === "TEXTAREA" || el.isContentEditable ? "textarea" : el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox" ? "combo" : "input", el });
      }
    }
    for (const it of items) {
      const lead = it.el || it.inputs[0];
      const { q, hint } = questionFor(lead);
      it.q = norm(q);
      it.hint = norm(hint);
      it.lead = lead;
      if (it.inputs) {
        it.options = it.inputs.map(optionLabel);
        it.isYN = it.options.length <= 3 && it.options.some((o) => YES.test(o.trim())) && it.options.some((o) => NO.test(o.trim()));
      } else if (it.kind === "select") {
        const opts = [...it.el.options].map((o) => norm(o.text));
        it.isYN = opts.some((o) => YES.test(o)) && opts.some((o) => NO.test(o)) && opts.length <= 5;
      }
    }
    return items;
  }

  // ------------------------------------------------------------------ marking
  const COLORS = { ok: "#22c55e", check: "#f5b31c", you: "#ef4444", essay: "#5aa9ff", kept: "#64748b", learn: "#2dd4bf" };
  function mark(el, status, note) {
    if (!el) return;
    el.setAttribute("data-jps", status);
    el.style.setProperty("outline", "2px solid " + COLORS[status], "important");
    el.style.setProperty("outline-offset", "2px", "important");
    if (note) el.setAttribute("title", "JobPilot: " + note);
  }
  function clearMarks() {
    document.querySelectorAll("[data-jps]").forEach((el) => { el.style.removeProperty("outline"); el.style.removeProperty("outline-offset"); el.removeAttribute("data-jps"); });
  }

  const isEmpty = (it) => {
    if (it.inputs) return !it.inputs.some((i) => i.checked);
    if (it.kind === "select") return !it.el.value || it.el.selectedIndex <= 0 && /select|choose|--/i.test(it.el.options[0] ? it.el.options[0].text : "");
    if (it.el.type === "file") return !(it.el.files && it.el.files.length);
    if (it.kind === "combo" && it.el.tagName !== "INPUT") return /select|choose|^$/i.test(txt(it.el));
    return !String(fieldValue(it.el)).trim();
  };

  // ------------------------------------------------------------------ main fill
  async function run(opts = {}) {
    const ctx = await send({ type: "context" });
    if (!ctx || ctx.error) return { error: (ctx && ctx.error) || "Could not reach JobPilot." };
    initAnswerMatch(ctx);
    window.__JPS.ctx = ctx;
    hookCapture();
    clearMarks();
    const items = collect();
    const report = { frame: isTop ? "top" : location.hostname, total: 0, filled: 0, uploaded: [], you: [], check: [], essay: [], never: [], learned: [], kept: 0 };
    const tryLearned = async (it, el, label) => {
      const hit = learnedFor(ctx, it);
      if (!hit) return false;
      if (!hit.sure) {
        const shown = Array.isArray(hit.entry.a) ? hit.entry.a.join(", ") : String(untemplatize(hit.entry.a, ctx.job)).slice(0, 60);
        mark(el, "check", "similar to a question you answered before — click Use in the panel if it fits");
        report.check.push({ q: label, why: "similar to: " + String(hit.entry.q).slice(0, 60), suggest: shown, useEntry: hit.entry, it, ref: el });
        return true;
      }
      if (!(await applyLearned(ctx, it, hit.entry))) return false;
      const shown = Array.isArray(hit.entry.a) ? hit.entry.a.join(", ") : String(untemplatize(hit.entry.a, ctx.job)).slice(0, 60);
      mark(it.inputs ? it.inputs.find((i) => i.checked) || el : el, "learn", "learned from your earlier answer" + (hit.entry.employer ? " (" + hit.entry.employer + ")" : "") + " — check it fits");
      report.learned.push({ q: label, suggest: "", why: shown, ref: el });
      report.filled++;
      return true;
    };
    if (!items.length) return report;

    const seen = new WeakSet();
    const processItem = async (it) => {
      seen.add(it.lead);
      const q = it.q || it.hint;
      const qh = (it.q + " " + it.hint).trim();
      if (!qh) return;
      const el = it.el || it.inputs[0];
      if (it.kind === "checkbox" && it.inputs.length === 1) {
        // a lone checkbox is never ticked for you; consent-style ones are flagged red
        const own = norm(optionLabel(el)) || it.q;
        const nv = RULES.slice(0, 5).find((r) => r.test(own, el));
        if (nv) { mark(el, "you", "you tick this (" + nv.why + ")"); report.never.push({ q: own.trim().slice(0, 140), why: nv.why, ref: el }); report.total++; }
        else if (/\?/.test(own)) { mark(el, "check", "checkbox — your call"); report.check.push({ q: own.trim().slice(0, 140), suggest: "", ref: el }); report.total++; }
        return;
      }
      let rule = RULES.find((r) => r.test(q, el) || (r.kind !== "essay" && r.kind !== "never" && r.test(it.hint, el)));
      // long questions in a textarea are essays, even if they mention "school" or "team"
      if (rule && it.kind === "textarea" && rule.kind === "fill" && !["skills", "address1", "languages"].includes(rule.id) && it.q.length > 40) rule = RULES.find((r) => r.id === "essay");
      if (rule && rule.kind === "skip") return;
      if (!rule) {
        // a question none of the rules know: answer it from what you taught it before
        if ((it.q || "").length < 4 || !isEmpty(it) || el.type === "password" || el.type === "file") return;
        report.total++;
        if (await tryLearned(it, el, it.q.slice(0, 140))) return;
        if (it.q.length >= 8) { mark(el, "check", "new question — answer it once and it's remembered"); report.check.push({ q: it.q.slice(0, 140), why: "new — will learn your answer", suggest: "", ref: el }); }
        return;
      }
      report.total++;
      const label = (it.q || it.hint).slice(0, 140);

      if (!opts.overwrite && !isEmpty(it) && rule.kind !== "never") { mark(el, "kept", "already filled — left as is"); report.kept++; return; }

      if (rule.kind === "never") { mark(it.inputs ? it.inputs[0] : el, "you", "you answer this one (" + rule.why + ")"); report.never.push({ q: label, why: rule.why, ref: el }); return; }

      if (rule.kind === "file") {
        const kind = rule.id === "transcript_file" ? "transcript" : "resume_" + (ctx.job ? ctx.job.track : "main");
        const name = await setFile(el, kind);
        if (name) { mark(el, "ok", "uploaded " + name); report.uploaded.push(name); report.filled++; }
        else { mark(el, "you", "no file saved yet — upload yours in the dashboard"); report.you.push({ q: label, suggest: "", ref: el }); }
        return;
      }

      if (rule.kind === "essay") {
        if (it.kind !== "textarea" && it.kind !== "input") {
          if (await tryLearned(it, el, label)) return;
          mark(el, "check", "new question — answer it once and it's remembered");
          report.check.push({ q: label, why: "new — will learn your answer", suggest: "", ref: el });
          return;
        }
        const limit = limitFor(el, it.q);
        // your own answer to this exact question beats the generic starter bank
        const lh = learnedFor(ctx, it);
        if (lh && lh.sure && lh.score >= 0.8 && await applyLearned(ctx, it, lh.entry)) {
          mark(el, "learn", "your saved answer" + (lh.entry.employer ? " from " + lh.entry.employer : "") + " — review before submitting");
          report.essay.push({ q: label, key: "learned", limit, chars: fieldValue(el).length, ref: el, filled: true });
          return;
        }
        const a = answerFor(ctx, it.q, limit);
        if (a) {
          setText(el, a.text);
          filledBy.set(el, { source: "starter", text: fieldValue(el) });
          mark(el, "essay", (a.approved === false ? "starter answer (not yet approved) — " : "") + "review before submitting");
          report.essay.push({ q: label, key: a.key, limit, chars: a.text.length, ref: el, filled: true });
        } else if (await tryLearned(it, el, label)) {
          return;
        } else {
          mark(el, "essay", "open question — use AI draft or write it");
          report.essay.push({ q: label, key: null, limit, ref: el, filled: false });
        }
        return;
      }

      if (rule.kind === "fill" && !NO_OVERRIDE.has(rule.id)) {
        const ov = learnedFor(ctx, it, { overrideOnly: true });
        if (ov && ov.score >= 0.9 && await applyLearned(ctx, it, ov.entry)) {
          mark(it.inputs ? it.inputs.find((i) => i.checked) || el : el, "learn", "your correction from an earlier form");
          report.learned.push({ q: label, suggest: "", why: "your correction", ref: el }); report.filled++;
          return;
        }
      }
      const val = rule.val ? rule.val(ctx, q, it.isYN, el) : "";
      if (val === "" || val === undefined || val === null) {
        if (await tryLearned(it, el, label)) return;
        const status = rule.kind === "you" ? "you" : "check";
        mark(el, status, rule.kind === "you" ? "only you can answer — save it once in Profile" : (rule.why || "check this"));
        (status === "you" ? report.you : report.check).push({ q: label, key: rule.key, ref: el, suggest: "" });
        return;
      }

      let ok = false;
      try {
        if (it.inputs) ok = setRadioGroup(it.inputs, val);
        else if (it.kind === "select") ok = setSelect(el, val);
        else if (it.kind === "combo") ok = await setCombobox(el, val);
        else if (typeof val === "object") ok = false;
        else { setText(el, String(val)); ok = true; }
      } catch (e) { ok = false; }

      const shown = typeof val === "object" ? (val.yes ? "Yes" : "No") : String(val);
      if (ok) { const cv = currentValue(it); if (cv) filledBy.set(el, { source: "profile", val: JSON.stringify(cv.a), rule: rule.id }); }
      if (ok && rule.kind !== "check") { mark(it.inputs ? it.inputs.find((i) => i.checked) || el : el, "ok", "filled: " + shown); report.filled++; }
      else { mark(el, "check", "couldn't select automatically — pick: " + shown); report.check.push({ q: label, suggest: shown, ref: el }); }
    };
    for (const it of items) await processItem(it);
    // Forms often reveal follow-up questions after an answer ("If yes, explain"): fill those too.
    for (let pass = 0; pass < 2; pass++) {
      await sleep(650);
      const fresh = collect().filter((it) => !seen.has(it.lead));
      if (!fresh.length) break;
      report.revealed = (report.revealed || 0) + fresh.length;
      for (const it of fresh) await processItem(it);
    }
    window.__JPS.last = report;
    if (report.total) showPanel(report, ctx);
    // With an AI key, open essay questions are written from your resume right away (you still read them).
    const blanks = report.essay.filter((e) => !e.filled && e.ref && document.contains(e.ref));
    if (ctx.hasKey && ctx.autoAI && blanks.length && !opts.noAI) { report.autoAI = blanks.length; setTimeout(() => aiDraft("blank"), 50); }
    return strip(report);
  }

  const strip = (r) => JSON.parse(JSON.stringify(r, (k, v) => (k === "ref" || k === "it" || k === "useEntry" ? undefined : v)));

  // ------------------------------------------------------------------ AI drafting of open questions
  function pageText() {
    const main = document.querySelector("main, article, [role='main'], #content, .job-description, [data-automation-id='jobPostingDescription']") || document.body;
    return txt(main).slice(0, 6000);
  }

  async function aiDraft(onlyEmpty = true) {
    const r = window.__JPS.last;
    if (!r) return { error: "Fill the page first." };
    // answers you taught it are already in your words, so AI leaves them alone
    const targets = r.essay.filter((e) => e.ref && document.contains(e.ref) && e.key !== "learned" &&
      (onlyEmpty === "blank" ? !e.filled : (!onlyEmpty || !e.filled || e.key)));
    let done = 0, flagged = 0, errors = [];
    const jt = pageText();
    for (const e of targets) {
      setPanelStatus(`AI drafting ${done + 1} of ${targets.length}…`);
      const starter = e.filled ? fieldValue(e.ref) : "";
      const res = await send({ type: "ai.draft", question: e.q, limit: e.limit || (e.ref.tagName === "TEXTAREA" ? 1200 : 300), jobText: jt, starter });
      if (res && res.text === "NEEDS_YOU") { mark(e.ref, "you", "AI won't answer this one — it's yours"); flagged++; }
      else if (res && res.text) { setText(e.ref, res.text); filledBy.set(e.ref, { source: "ai", text: fieldValue(e.ref) }); mark(e.ref, "essay", "AI draft — read before submitting"); e.filled = true; done++; }
      else errors.push((res && res.error) || "no response");
      if (errors.length >= 2) break;
    }
    setPanelStatus(errors.length ? "AI error: " + errors[0] : `AI drafted ${done} answer${done === 1 ? "" : "s"}. Read each one before you submit.`);
    return { done, flagged, errors };
  }

  // ------------------------------------------------------------------ panel
  function setPanelStatus(t) { const s = document.querySelector("#jps-panel .jps-status"); if (s) s.textContent = t; }

  function showPanel(r, ctx) {
    let p = document.getElementById("jps-panel");
    if (p) p.remove();
    p = document.createElement("div");
    p.id = "jps-panel";
    const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const list = (arr, cls) => arr.map((x, i) => `<li class="${cls}" data-i="${i}" data-l="${cls}"><span>${esc(x.q || "(unlabeled field)")}${x.why ? ` <em>${esc(x.why)}</em>` : ""}${x.suggest ? ` <b>→ ${esc(x.suggest)}</b>` : ""}</span><button class="go">Go</button>${x.useEntry ? '<button class="use">Use</button>' : x.suggest ? '<button class="cp">Copy</button>' : ""}</li>`).join("");
    const job = ctx.job;
    p.innerHTML = `
      <div class="jps-head"><strong>JobPilot</strong><span>${job ? esc(job.employer) + " · #" + job.n : "No job selected"}</span><button class="x" title="Close">×</button></div>
      <div class="jps-stats">
        <div><b class="g">${r.filled}</b>filled</div><div><b class="b">${r.essay.length}</b>answers</div>
        <div><b class="y">${r.check.length}</b>check</div><div><b class="r">${r.you.length + r.never.length}</b>yours</div>
      </div>
      ${r.learned.length ? `<div class="jps-note jps-learned">✓ ${r.learned.length} filled from answers you taught it</div>` : ""}
      ${r.uploaded.length ? `<div class="jps-note">Uploaded: ${esc(r.uploaded.join(", "))}</div>` : ""}
      <ul class="jps-list">${list(r.learned, "learn")}${list(r.you, "you")}${list(r.never, "never")}${list(r.check, "check")}${list(r.essay.map((e) => ({ q: e.q, why: e.filled ? (e.key || "answer") + (e.limit ? " · " + e.limit + " max" : "") : "open — draft it" })), "essay")}</ul>
      <div class="jps-actions">
        <button class="ai" ${ctx.hasKey ? "" : "disabled title='Add an API key in Settings'"}>✦ AI-tailor answers</button>
        <button class="again">Fill again</button>
        <button class="sub">I submitted it</button>
      </div>
      <div class="jps-confirm" hidden><input class="jps-conf" placeholder="Confirmation # (optional)"><button class="jps-log">Log it</button></div>
      <div class="jps-status">${ctx.hasKey ? "Review every colored field. You click Submit." : "No AI key: essay questions use your saved answers. Add a Claude or ChatGPT key in Settings to have them written for you."}</div>
      <div class="jps-foot">Answers you give to red, yellow or blank fields are saved as you go and filled in for you next time.</div>`;
    document.documentElement.appendChild(p);
    const groups = { learn: r.learned, you: r.you, never: r.never, check: r.check, essay: r.essay };
    p.querySelector(".x").onclick = () => p.remove();
    p.querySelectorAll("li").forEach((li) => {
      const item = groups[li.dataset.l][+li.dataset.i];
      li.querySelector(".go").onclick = () => { item.ref.scrollIntoView({ behavior: "smooth", block: "center" }); setTimeout(() => item.ref.focus && item.ref.focus({ preventScroll: true }), 300); };
      const use = li.querySelector(".use");
      if (use) use.onclick = async () => {
        if (await applyLearned(ctx, item.it, item.useEntry)) { mark(item.ref, "learn", "your earlier answer"); use.textContent = "Used"; use.disabled = true; li.classList.remove("check"); li.classList.add("learn"); }
        else use.textContent = "No match";
      };
      const cp = li.querySelector(".cp");
      if (cp) cp.onclick = () => navigator.clipboard.writeText(item.suggest).then(() => (cp.textContent = "Copied"));
    });
    p.querySelector(".ai").onclick = () => aiDraft(false);
    p.querySelector(".again").onclick = () => run({ overwrite: false });
    p.querySelector(".sub").onclick = () => { const b = p.querySelector(".jps-confirm"); b.hidden = false; p.querySelector(".jps-conf").focus(); };
    const log = async () => {
      const conf = p.querySelector(".jps-conf").value.trim();
      const res = await send({ type: "markSubmitted", conf, url: location.href });
      p.querySelector(".jps-confirm").hidden = true;
      setPanelStatus(res && res.ok ? `Logged #${res.n} as submitted. Follow up ${res.followUp}. Next job is selected.` : "Couldn't log it — mark it in the dashboard.");
    };
    p.querySelector(".jps-log").onclick = log;
    p.querySelector(".jps-conf").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); log(); } };
  }

  window.__JPS = { run, aiDraft, collect, questionFor, capture, version: VERSION,
    alive: () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } } };
})();
