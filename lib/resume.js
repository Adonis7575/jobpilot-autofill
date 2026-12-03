/* Resume reader: turns a resume file into profile, experience, skills, search terms and answers.
 * Text extraction runs entirely in this browser (PDF via the bundled pdf.js, Word via a tiny unzip).
 * Without an AI key a rule-based parser fills the basics; with a key, the AI does a fuller read. */
(function (root) {
  const SEED = root.JPS_SEED;

  // ---------------------------------------------------------------- text extraction
  async function pdfText(buf) {
    const lib = root.pdfjsLib;
    if (!lib) throw new Error("PDF reader didn't load. Try a Word file or paste the text.");
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) lib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.min.js");
    else lib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
    const doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    const out = [];
    for (let n = 1; n <= Math.min(doc.numPages, 8); n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      let line = "", lastY = null, lastX = null;
      for (const it of tc.items) {
        const y = it.transform[5], x = it.transform[4];
        if (lastY !== null && Math.abs(y - lastY) > 2.5) { out.push(line); line = ""; lastX = null; }
        else if (line && lastX !== null && x - lastX > 18 && !/\s$/.test(line)) line += "   ";
        line += it.str;
        lastY = y; lastX = x + (it.width || 0);
        if (it.hasEOL) { out.push(line); line = ""; lastY = null; lastX = null; }
      }
      if (line) out.push(line);
      out.push("");
    }
    return out.join("\n");
  }

  async function inflateRaw(bytes) {
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function docxText(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("That Word file looks damaged. Try saving it again or upload a PDF.");
    let p = dv.getUint32(eocd + 16, true);
    const count = dv.getUint16(eocd + 10, true);
    const dec = new TextDecoder();
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      if (name === "word/document.xml") {
        const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        const raw = u8.subarray(start, start + csize);
        const xml = dec.decode(method === 8 ? await inflateRaw(raw) : raw);
        return xml.replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<[^>]+>/g, "")
          .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      }
      p += 46 + nlen + elen + clen;
    }
    throw new Error("Couldn't find the text in that Word file. Upload a PDF instead.");
  }

  async function extract(file) {
    const name = (file.name || "").toLowerCase();
    const buf = await file.arrayBuffer();
    if (name.endsWith(".pdf") || file.type === "application/pdf") return { text: await pdfText(buf), kind: "pdf" };
    if (name.endsWith(".docx")) return { text: await docxText(buf), kind: "docx" };
    if (name.endsWith(".doc")) throw new Error("Old .doc files can't be read. Save it as .docx or PDF and try again.");
    return { text: new TextDecoder().decode(buf), kind: "text" };
  }

  // ---------------------------------------------------------------- rule-based parser (no AI key)
  const STATES = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico" };
  const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const MON = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
  const RANGE = new RegExp("((?:" + MON + "\\s+)?(?:19|20)\\d\\d|\\d{1,2}/(?:19|20)\\d\\d)\\s*(?:–|—|-|to|through)\\s*((?:" + MON + "\\s+)?(?:19|20)\\d\\d|\\d{1,2}/(?:19|20)\\d\\d|present|current|now|today)", "i");
  const HEAD = /^(education|academic background|experience|work experience|professional experience|relevant experience|employment(?: history)?|work history|skills|technical skills|core competencies|competencies|skills (?:&|and) (?:interests|abilities|tools)|projects|academic projects|certifications?|licenses?(?: (?:&|and) certifications)?|leadership(?: experience)?|activities|leadership (?:&|and) activities|summary|professional summary|profile|objective|languages|awards|honors(?: (?:&|and) awards)?|volunteer(?:ing| experience)?|coursework|relevant coursework|interests)\s*:?$/i;
  const ROLE = /\b(intern|internship|manager|assistant|engineer|analyst|associate|coordinator|specialist|developer|director|lead|leader|representative|consultant|technician|teacher|instructor|tutor|server|cashier|clerk|owner|founder|co-founder|volunteer|supervisor|administrator|officer|designer|writer|editor|researcher|research assistant|nurse|accountant|advisor|agent|trainer|coach|scientist|programmer|architect|president|vice president|treasurer|secretary|crew|barista|sales|marketing|operator|mechanic|electrician|fellow|apprentice|staff|member)\b/i;
  const SPOKEN = /\b(english|spanish|french|german|italian|portuguese|mandarin|chinese|cantonese|japanese|korean|arabic|hindi|urdu|bengali|russian|vietnamese|tagalog|filipino|polish|ukrainian|dutch|greek|turkish|hebrew|persian|farsi|swahili|asl|american sign language)\b/gi;

  const titleCase = (s) => String(s || "").toLowerCase().replace(/(^|[\s'-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/^[•·▪●◦*\-–—\s]+/, "").trim();

  function monthIndex(s) { const m = String(s || "").toLowerCase().match(/[a-z]+/); if (!m) return -1; return MONTHS.findIndex((x) => x.startsWith(m[0].slice(0, 3))); }
  function toMonths(s, end) {
    s = String(s || "").trim().toLowerCase();
    if (/present|current|now|today/.test(s)) { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); }
    const mm = s.match(/^(\d{1,2})\/((?:19|20)\d\d)$/);
    if (mm) return +mm[2] * 12 + (+mm[1] - 1);
    const y = +(s.match(/(19|20)\d\d/) || [0])[0];
    if (!y) return null;
    const mi = monthIndex(s);
    return y * 12 + (mi >= 0 ? mi : end ? 11 : 0);
  }

  function sections(lines) {
    const out = { _top: [] }; let cur = "_top";
    for (const l of lines) {
      const t = l.trim();
      if (t.length < 45 && HEAD.test(t.replace(/[^\w &]/g, " ").replace(/\s+/g, " ").trim())) {
        const h = t.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
        cur = /educat|academic background|coursework/.test(h) ? (/coursework/.test(h) ? "coursework" : "education")
          : /skill|competenc/.test(h) ? "skills"
          : /project/.test(h) ? "projects"
          : /certif|licen/.test(h) ? "certs"
          : /language/.test(h) ? "languages"
          : /summary|profile|objective/.test(h) ? "summary"
          : /leadership|activities|volunteer/.test(h) ? "activities"
          : /award|honor/.test(h) ? "awards"
          : /interest/.test(h) ? "interests"
          : "experience";
        out[cur] = out[cur] || [];
        continue;
      }
      (out[cur] = out[cur] || []).push(l);
    }
    return out;
  }

  function parseEducation(lines) {
    const ed = {};
    const txt = lines.join("\n");
    const schoolLine = lines.find((l) => /(university|college|institute|school of|academy|polytechnic)/i.test(l));
    if (schoolLine) {
      const piece = schoolLine.split(/\s{3,}|\t| \| | – | — |,/).map(clean).find((x) => /(university|college|institute|school of|academy|polytechnic)/i.test(x)) || schoolLine;
      ed.school = clean(piece.replace(RANGE, "").replace(/\b(19|20)\d\d\b.*$/, ""));
      // "Texas State University San Marcos, TX" (columns merged by the PDF): drop the trailing city
      const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(esc(ed.school) + "\\s*,\\s*[A-Z]{2}\\b").test(schoolLine)) {
        const w = ed.school.split(" ");
        for (let k = 1; k <= 3 && k < w.length - 1; k++) {
          const rest = w.slice(0, -k).join(" ");
          if (/(university|college|institute|academy|polytechnic|school)( of( the)? [A-Z][\w&.'-]*( [A-Z][\w&.'-]*){0,2})?$/i.test(rest)) { ed.school = rest; break; }
        }
      }
    }
    const degRe = /(Bachelor(?:'s)?(?: of [A-Z][a-z]+(?: [A-Z][a-z]+){0,2})?|Master(?:'s)?(?: of [A-Z][a-z]+(?: [A-Z][a-z]+){0,2})?|Associate(?:'s)?(?: of [A-Z][a-z]+(?: [A-Z][a-z]+){0,1})?|Doctor(?: of [A-Z][a-z]+)?|Ph\.?\s?D\.?|MBA|B\.?\s?S\.?(?:E\.?)?|B\.?\s?A\.?|B\.?B\.?A\.?|M\.?\s?S\.?|M\.?\s?A\.?|A\.?\s?A\.?|A\.?\s?S\.?|BSN|MSN)(?=[\s,.:]|$)/;
    const dl = lines.find((l) => degRe.test(l)) || "";
    const dm = dl.match(degRe);
    if (dm) {
      const raw = dm[1].replace(/\s/g, "");
      const map = { "BS": "Bachelor of Science", "B.S.": "Bachelor of Science", "BSE": "Bachelor of Science in Engineering", "B.S.E.": "Bachelor of Science in Engineering", "BA": "Bachelor of Arts", "B.A.": "Bachelor of Arts", "BBA": "Bachelor of Business Administration", "B.B.A.": "Bachelor of Business Administration", "MS": "Master of Science", "M.S.": "Master of Science", "MA": "Master of Arts", "M.A.": "Master of Arts", "MBA": "Master of Business Administration", "PhD": "Doctor of Philosophy", "Ph.D.": "Doctor of Philosophy", "Ph.D": "Doctor of Philosophy", "AA": "Associate of Arts", "A.A.": "Associate of Arts", "AS": "Associate of Science", "A.S.": "Associate of Science", "BSN": "Bachelor of Science in Nursing", "MSN": "Master of Science in Nursing" };
      ed.degree = map[raw] || map[raw.replace(/\.$/, "")] || dm[1].replace(/'s$/, "").replace(/^Bachelor$/, "Bachelor's degree").replace(/^Master$/, "Master's degree");
      const after = dl.slice(dl.indexOf(dm[1]) + dm[1].length);
      const mj = after.match(/^\s*(?:degree\s+)?(?:in|of|,|:|–|-)?\s*([A-Z][A-Za-z&/ ]{2,60}?)(?=\s*(?:,|\||–|—|\(|\bminor\b|\bconcentration\b|\bGPA\b|\bexpected\b|\bclass of\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(?:19|20)\d\d|\b(?:19|20)\d\d\b|\s{3,}|$))/i);
      if (mj) ed.major = clean(mj[1]);
      const minor = txt.match(/\b(?:minor|concentration|emphasis)\s*(?:in|:)?\s*([A-Z][A-Za-z&/ ]{2,40})/i);
      if (minor) ed.concentration = clean(minor[1]).replace(/\s+(GPA|Expected|Graduat).*/i, "");
    }
    const grad = txt.match(new RegExp("(?:expected|anticipated|graduat\\w*|class of|conferred)?\\s*:?\\s*(" + MON + ")\\s+((?:19|20)\\d\\d)", "i"))
      || txt.match(/(?:expected|anticipated|graduat\w*|class of)\s*:?\s*((?:19|20)\d\d)/i);
    if (grad) {
      if (grad[3] || (grad[1] && /[a-z]/i.test(grad[1]) && grad[2])) {
        const mi = monthIndex(grad[1]); if (mi >= 0) ed.grad_month = titleCase(MONTHS[mi]);
        ed.grad_year = (txt.match(new RegExp(grad[1].replace(".", "\\.") + "\\s+((?:19|20)\\d\\d)", "i")) || [])[1] || "";
      } else ed.grad_year = grad[1];
    }
    if (!ed.grad_year) { const r = txt.match(RANGE); if (r) ed.grad_year = (String(r[3] || r[0]).match(/(19|20)\d\d/) || [""])[0]; }
    if (!ed.grad_year) { const ys = (txt.match(/\b(19|20)\d\d\b/g) || []).map(Number); if (ys.length) ed.grad_year = String(Math.max(...ys)); }
    const g = txt.match(/\bGPA\b[^0-9]{0,12}([0-4]\.\d{1,2})/i) || txt.match(/([0-4]\.\d{1,2})\s*(?:\/\s*4\.0+)?\s*GPA/i);
    if (g) ed.gpa = g[1];
    return ed;
  }

  function parseExperience(lines) {
    const jobs = [];
    const isBullet = (l) => /^\s*[•·▪●◦*\-–]\s+/.test(l);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const r = l.match(RANGE);
      if (!r || isBullet(l)) continue;
      let head = clean(l.replace(r[0], " ").replace(/[|,–—-]\s*$/, "").replace(/\s{2,}/g, "   "));
      let prev = i > 0 && !isBullet(lines[i - 1]) && !lines[i - 1].match(RANGE) ? clean(lines[i - 1]) : "";
      let next = i + 1 < lines.length && !isBullet(lines[i + 1]) && !lines[i + 1].match(RANGE) ? clean(lines[i + 1]) : "";
      const parts = head.split(/\s{3,}|\t| \| | – | — | at |, (?=[A-Z])/).map(clean).filter((x) => x && !/^[A-Za-z .'-]+,\s*[A-Z]{2}$/.test(x) && !/^remote$/i.test(x));
      let title = "", company = "", location = (head.match(/([A-Z][A-Za-z .'-]+,\s*[A-Z]{2})\b/) || [])[1] || "";
      if (parts.length >= 2) {
        const ti = parts.findIndex((x) => ROLE.test(x));
        title = ti >= 0 ? parts[ti] : parts[0];
        company = parts.find((x, k) => k !== (ti >= 0 ? ti : 0)) || "";
      } else if (parts.length === 1) {
        if (ROLE.test(parts[0])) { title = parts[0]; company = prev && !ROLE.test(prev) ? prev : next && !ROLE.test(next) && next.length < 70 ? next : ""; }
        else { company = parts[0]; title = next && ROLE.test(next) && next.length < 70 ? next : prev && ROLE.test(prev) ? prev : ""; }
      } else if (prev) {
        const pp = prev.split(/\s{3,}|\t| \| | – | — | at |, (?=[A-Z])/).map(clean).filter(Boolean);
        title = pp.find((x) => ROLE.test(x)) || pp[0] || ""; company = pp.find((x) => x !== title) || (ROLE.test(next) ? "" : next);
      }
      company = company.replace(/\s*[A-Z][A-Za-z .'-]+,\s*[A-Z]{2}\s*$/, "").replace(/[\s—–\-|,:]+$/, "").trim();
      title = title.replace(/[\s—–\-|,:]+$/, "").trim();
      let summary = "";
      for (let k = i + 1; k < Math.min(lines.length, i + 8); k++) { if (isBullet(lines[k])) { summary = clean(lines[k]); break; } if (lines[k].match(RANGE)) break; }
      if (!title && !company) continue;
      jobs.push({ title: title.slice(0, 80), company: company.slice(0, 80), location, start: r[1], end: titleCase(r[3] || r[2] || ""), summary: summary.slice(0, 220), _a: toMonths(r[1]), _b: toMonths(r[3] || r[2] || r[0].split(/–|—|-|to/).pop(), true) });
    }
    return jobs;
  }

  function yearsFrom(jobs) {
    const iv = jobs.filter((j) => j._a && j._b && j._b >= j._a).map((j) => [j._a, j._b]).sort((a, b) => a[0] - b[0]);
    let total = 0, cur = null;
    for (const [a, b] of iv) { if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0] + 1; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
    if (cur) total += cur[1] - cur[0] + 1;
    return total ? String(Math.max(0, Math.round(total / 12))) : "";
  }

  function splitList(lines) {
    return lines.join("\n").split(/[\n,•·|;▪●]/).map((x) => x.replace(/^[^:]{2,30}:\s*/, "").replace(/^[\s*\-–]+|[\s.]+$/g, "")).map((x) => x.trim())
      .filter((x) => x.length > 1 && x.length < 40 && !/^(and|or|etc)$/i.test(x));
  }

  function basicParse(text) {
    const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => l.replace(/ /g, " ").trimEnd()).filter((l) => l.trim());
    const all = lines.join("\n");
    const p = {};
    const email = all.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/); if (email) p.email = email[0];
    const phone = all.match(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/); if (phone) p.phone = phone[0].trim();
    const li = all.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+\/?/i); if (li) p.linkedin = (/^http/.test(li[0]) ? "" : "https://") + li[0].replace(/\/$/, "");
    const gh = all.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[A-Za-z0-9_-]+/i); if (gh) p.github = (/^http/.test(gh[0]) ? "" : "https://") + gh[0];
    const urls = (all.match(/\b(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|app|me|co|site|xyz|ai|page|tech|design|portfolio)(?:\/[\w\-./]*)?\b/gi) || [])
      .filter((u) => !/linkedin|github|@|gmail|yahoo|outlook|hotmail|icloud/i.test(u) && !(p.email && p.email.includes(u)));
    if (urls[0]) p.portfolio = (/^http/.test(urls[0]) ? "" : "https://") + urls[0];
    // name: first short line of words near the top
    const top = lines.slice(0, 6);
    const nameLine = top.find((l) => { const t = l.trim(); return t.length < 40 && /^[A-Za-zÀ-ÿ'’.\- ]+$/.test(t) && t.split(/\s+/).length >= 2 && t.split(/\s+/).length <= 4 && !HEAD.test(t) && !/resume|curriculum|vitae/i.test(t); });
    if (nameLine) {
      const w = nameLine.trim().split(/\s+/).map((x) => (x === x.toUpperCase() ? titleCase(x) : x));
      p.first_name = w[0]; p.last_name = w[w.length - 1];
      p.preferred_name = w[0];
    }
    // address / city, ST ZIP
    const headTxt = lines.slice(0, 8).join("  |  ");
    const csz = headTxt.match(/([A-Z][A-Za-z .'-]{1,30}),\s*([A-Z]{2})\b\.?\s*(\d{5})?/);
    if (csz && STATES[csz[2]]) { p.city = csz[1].trim().split(/\s{2,}|\|/).pop().trim(); p.state_abbr = csz[2]; p.state = STATES[csz[2]]; if (csz[3]) p.zip = csz[3]; p.country = "United States"; }
    else { const full = Object.entries(STATES).find(([ab, name]) => new RegExp(",\\s*" + name + "\\b").test(headTxt)); if (full) { p.state = full[1]; p.state_abbr = full[0]; const c = headTxt.match(new RegExp("([A-Z][A-Za-z .'-]{1,30}),\\s*" + full[1])); if (c) p.city = c[1].trim(); } }
    const street = headTxt.match(/\b\d{1,6}\s+[A-Za-z0-9 .'-]{2,40}?\b(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|way|court|ct|place|pl|circle|cir|trail|trl|parkway|pkwy|highway|hwy|terrace|ter)\b\.?(?:\s*(?:apt|unit|suite|ste|#)\s*[\w-]+)?/i);
    if (street) p.address1 = street[0].trim();

    const sec = sections(lines);
    Object.assign(p, parseEducation(sec.education || []));
    const expLines = (sec.experience || []).concat(sec.activities || []);
    let experience = parseExperience(sec.experience || []);
    if (!experience.length) experience = parseExperience(lines.filter((l) => !(sec.education || []).includes(l)));
    if (experience[0]) { p.current_title = experience[0].title; p.current_company = experience[0].company; }
    p.years_experience = yearsFrom(parseExperience(sec.experience || []));
    const SPOKEN1 = new RegExp(SPOKEN.source, "i");
    const skillLines = (sec.skills || []).filter((l) => !(/^\s*(spoken )?languages?\s*:/i.test(l) && SPOKEN1.test(l)));
    const skills = [...new Set(splitList(skillLines))].filter((x) => !SPOKEN1.test(x.split(/\s/)[0])).slice(0, 25);
    const langsTxt = (sec.languages || []).join(" ") + " " + (sec.skills || []).filter((l) => /^\s*languages?\s*:/i.test(l)).join(" ");
    const spoken = [...new Set((langsTxt.match(SPOKEN) || []).map(titleCase))];
    if (spoken.length) p.languages = spoken.join(", ");

    const titles = experience.map((e) => e.title).filter(Boolean);
    const field = p.major || titles[0] || "";
    const kw = new Set();
    const strip = (t) => String(t || "").toLowerCase().replace(/\b(senior|sr\.?|junior|jr\.?|lead|head|intern|internship|assistant|associate|i|ii|iii|part[- ]time|student|volunteer)\b/g, " ").replace(/[^a-z0-9+#/ ]/g, " ").replace(/\s+/g, " ").trim();
    for (const t of [p.major, p.current_title, titles[1]]) { const b = strip(t); if (b.length > 2) kw.add(b); }
    strip(p.major).split(" ").filter((w) => w.length > 3 && !/^(and|with|the|for|science|studies|arts|general)$/.test(w)).forEach((w) => kw.add(w));
    const student = p.grad_year && +p.grad_year >= new Date().getFullYear();
    const t0 = p.current_title || titles[0] || "";
    const searches = [];
    if (field) searches.push([field + (student ? " internship" : " entry level"), field + (student ? " intern" : " entry level")]);
    if (t0 && t0 !== field) searches.push([t0, t0.replace(/\bintern(ship)?\b/i, "").trim() || t0]);
    if (field) searches.push(["New grad · " + field, field + " new grad"]);
    if (p.city) searches.push(["Near " + p.city, (field || t0) + " " + p.city]);
    if (field || t0) searches.push(["Remote", "remote " + (field || t0)]);

    return {
      profile: p, experience: experience.map(({ _a, _b, ...e }) => e), skills,
      keywords: [...kw].slice(0, 12), target_roles: titles.slice(0, 4),
      tracks: [{ id: "main", label: field || "Main resume", keywords: [...kw].slice(0, 8) }],
      searches: searches.slice(0, 6), facts: ""
    };
  }

  // Simple starter text when there's no AI key: only stitched from what the resume says.
  function basicWriting(state) {
    const p = state.profile, name = [p.first_name, p.last_name].filter(Boolean).join(" ");
    const study = p.major ? `${p.degree ? p.degree + " in " : "a degree in "}${p.major}${p.school ? " from " + p.school : ""}${p.grad_year ? " (" + [p.grad_month, p.grad_year].filter(Boolean).join(" ") + ")" : ""}` : p.school ? `my studies at ${p.school}` : "";
    const exp = state.experience.filter((e) => e.title).slice(0, 2);
    const expLine = exp.length ? `Most recently I worked as ${exp[0].title}${exp[0].company ? " at " + exp[0].company : ""}${exp[1] ? ", and before that as " + exp[1].title + (exp[1].company ? " at " + exp[1].company : "") : ""}.` : "";
    const sk = (state.skills.main || []).slice(0, 4);
    const skLine = sk.length ? ` My strengths include ${sk.slice(0, -1).join(", ")}${sk.length > 1 ? " and " : ""}${sk[sk.length - 1]}.` : "";
    const about = `${study ? "I'm finishing " + study.replace(/^a degree/, "a degree") + "." : ""} ${expLine}${skLine}`.replace(/\s+/g, " ").trim();
    const answers = {};
    if (about.length > 40) answers.about_me = { short: about.slice(0, 600), long: (about + " I'm looking for a {role} role where I can keep building on that experience, and {company} is a place I'd be glad to do it.").slice(0, 1200) };
    const contact = [p.phone, p.email].filter(Boolean).join(" · ");
    const cover = name ? `Dear {company} Hiring Team,

I am applying for the {role} position. ${about}

I would bring {company} the same reliability and willingness to learn that I've shown in every role on my resume. Thank you for your consideration; I would welcome the chance to talk.

Sincerely,
${name}${contact ? "\n" + contact : ""}` : "";
    return { answers, cover };
  }

  // ---------------------------------------------------------------- apply to saved state
  const FIELD_KEYS = (() => { const k = []; for (const g of Object.values(SEED.PROFILE)) for (const [key, f] of Object.entries(g.fields)) k.push([key, f.status]); return k; })();

  function apply(state, parsed, opts = {}) {
    const P = parsed.profile || {};
    for (const [key, status] of FIELD_KEYS) {
      const v = P[key] != null ? String(P[key]).trim() : "";
      if (!v) continue;
      if (status === "resume") state.profile[key] = v;
      else if (!String(state.profile[key] || "").trim()) state.profile[key] = v;   // "you" fields (GPA) only fill blanks
    }
    if (P.state_abbr && !P.state && STATES[P.state_abbr.toUpperCase()]) state.profile.state = STATES[P.state_abbr.toUpperCase()];
    if (!state.profile.preferred_name && state.profile.first_name) state.profile.preferred_name = state.profile.first_name;
    state.experience = (parsed.experience || []).filter((e) => e && (e.title || e.company)).slice(0, 12);
    const tracks = {}; const skills = {};
    const list = (parsed.skills || []).map(String).filter(Boolean).slice(0, 25);
    (parsed.tracks && parsed.tracks.length ? parsed.tracks : [{ id: "main", label: "Main resume", keywords: [] }]).slice(0, 3).forEach((t, i) => {
      const id = i === 0 ? "main" : "alt" + i;
      tracks[id] = { label: String(t.label || (i ? "Alternate " + i : "Main resume")).slice(0, 40), keywords: (t.keywords || []).map((x) => String(x).toLowerCase()).slice(0, 15) };
      skills[id] = list;
    });
    state.tracks = tracks; state.skills = skills;
    state.keywords = (parsed.keywords || []).map((x) => String(x).toLowerCase().trim()).filter((x) => x.length > 1).slice(0, 15);
    state.targetRoles = (parsed.target_roles || []).slice(0, 6);
    state.searches = (parsed.searches || []).filter((x) => Array.isArray(x) && x[0] && x[1]).slice(0, 7);
    state.resumeText = opts.text || state.resumeText || "";
    state.facts = String(parsed.facts || "").trim() || state.resumeText;
    state.parsedBy = opts.by || "basic";
    // writing: only replace answers you haven't approved
    const w = opts.writing || {};
    for (const [k, a] of Object.entries(w.answers || {})) {
      if (!state.answers[k] || state.answers[k].approved) continue;
      const short = String(a.short || "").trim(), long = String(a.long || "").trim();
      if (short || long) state.answers[k] = { short: short.slice(0, 600), long: long.slice(0, 1200), approved: false };
    }
    if (w.cover && (!state.coverLetter || state.coverFromSetup)) { state.coverLetter = w.cover; state.coverFromSetup = true; }
    return state;
  }

  root.JPS_RESUME = { extract, basicParse, basicWriting, apply, STATES };
})(typeof self !== "undefined" ? self : globalThis);
