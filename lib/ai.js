/* AI helper: one function, three providers. The key stays in this browser's extension storage
 * and goes only to the provider you pick. Everything it writes is limited to the facts on your resume. */
(function (root) {
  const PROVIDERS = {
    anthropic: { label: "Claude (Anthropic)", defaultModel: "claude-sonnet-5-5", keyHint: "sk-ant-...", keyUrl: "https://console.anthropic.com/settings/keys" },
    openai: { label: "ChatGPT (OpenAI)", defaultModel: "gpt-5.4-mini", keyHint: "sk-...", keyUrl: "https://platform.openai.com/api-keys" },
    compatible: { label: "OpenAI-compatible (OpenRouter, Groq, etc.)", defaultModel: "", keyHint: "your key", needsBase: true }
  };

  // Who we're writing for. Set from saved state before any AI call.
  let CTX = { name: "the applicant", facts: "", signature: "" };
  function useState(state) {
    const p = (state && state.profile) || {};
    const name = [p.first_name, p.last_name].filter(Boolean).join(" ") || "the applicant";
    const contact = [p.phone, p.email, p.portfolio || p.linkedin].filter(Boolean).map((x) => String(x).replace(/^https?:\/\//, "")).join(" · ");
    let facts = (state && (state.facts || state.resumeText)) || "";
    // The work history as you keep it on the Profile tab wins over what was first read from the resume.
    const exp = ((state && state.experience) || []).filter((x) => x && (x.title || x.company));
    if (exp.length) facts += "\n\nWORK HISTORY (kept up to date by them; use this over anything above if they differ):\n" +
      exp.map((x) => `- ${[x.title, x.company].filter(Boolean).join(", ")}${x.location ? " (" + x.location + ")" : ""}${x.start || x.end ? ", " + [x.start, x.end].filter(Boolean).join(" to ") : ""}${x.summary ? ": " + x.summary : ""}`).join("\n");
    CTX = { name, facts, signature: "Sincerely,\n" + name + (contact ? "\n" + contact : "") };
    return CTX;
  }

  function system() {
    return `You write job-application text for ${CTX.name}, in their first-person voice: direct, concrete, confident, no fluff, no buzzword stacks, no em dashes.
Hard rules:
1. Use ONLY facts in the FACTS block (their resume), in THEIR OWN PAST ANSWERS when given (they wrote or approved those, so they are true), and the job details given. Never invent employers, numbers, titles, dates, awards, tools, coursework or outcomes. If the question asks about something the facts don't cover, answer honestly with the closest real experience instead of making something up.
2. Never answer questions about work authorization, visa sponsorship, citizenship, security clearance, export control, salary or pay, GPA, EEO/demographics, criminal history, or references. For those, output exactly: NEEDS_YOU
3. Output plain text only: no markdown, no headings, no quotation marks around the answer, no preamble like "Here is".
4. Respect the character limit strictly (count spaces). Aim for 85-95% of the limit.
5. When job details are given, connect their real experience to that specific team, product or mission in one or two concrete sentences. Do not flatter the company.

FACTS:
${CTX.facts.slice(0, 12000) || "(no resume loaded yet)"}`;
  }

  async function call(settings, user, opts = {}) {
    const p = settings.provider || "anthropic";
    const key = (settings.apiKey || "").trim();
    if (!key) throw new Error("No API key yet. Add one in Settings.");
    const model = (settings.model || PROVIDERS[p].defaultModel || "").trim();
    if (!model) throw new Error("Set a model name in Settings.");
    const max = opts.maxTokens || 1200;
    const sys = opts.system || system();
    let res, data;
    if (p === "anthropic") {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true"
        },
        body: JSON.stringify({ model, max_tokens: max, system: sys, messages: [{ role: "user", content: user }] })
      });
      data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data.error && data.error.message) || "Anthropic error " + res.status);
      return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    }
    const base = p === "openai" ? "https://api.openai.com/v1" : (settings.baseUrl || "").replace(/\/+$/, "");
    if (!base) throw new Error("Set the base URL for your OpenAI-compatible provider in Settings.");
    res = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + key },
      // OpenAI's current models think before answering and count that toward the limit, so give them room.
      body: JSON.stringify(p === "openai"
        ? { model, max_completion_tokens: max + 4000, messages: [{ role: "system", content: sys }, { role: "user", content: user }] }
        : { model, max_tokens: max, messages: [{ role: "system", content: sys }, { role: "user", content: user }] })
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && (data.error.message || data.error)) || "Provider error " + res.status);
    return ((data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "").trim();
  }

  function clampText(t, limit) {
    t = (t || "").replace(/^["'\s]+|["'\s]+$/g, "").replace(/—/g, ", ");
    if (!limit || t.length <= limit) return t;
    const cut = t.slice(0, limit);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    return end > limit * 0.6 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + ".";
  }

  function jobBlock(job, jobText) {
    if (!job) return "";
    let s = `JOB: ${job.role} at ${job.employer}${job.mode ? " (" + job.mode + ")" : ""}.`;
    if (jobText) s += `\nPOSTING TEXT (may be partial):\n${jobText.slice(0, 6000)}`;
    return s;
  }

  function parseJSON(text) {
    const t = String(text || "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a < 0 || b < a) throw new Error("The AI didn't return the expected format. Try again.");
    return JSON.parse(t.slice(a, b + 1));
  }

  const READER = `You read resumes and return strict JSON. Use only what the resume says. Never guess or invent anything: leave a field "" (or [] for lists) when the resume doesn't state it. Output JSON only, no commentary.`;

  const AI = {
    PROVIDERS,
    useState,
    system,
    call,
    clampText,
    parseJSON,
    examplesFrom(state) {
      // Your own longer answers, most used first: they teach the AI your voice and extra true facts.
      return Object.values(state.learned || {})
        .filter((e) => e.enabled !== false && e.kind === "text" && typeof e.a === "string" && e.a.length > 120)
        .sort((a, b) => (b.uses || 0) + (b.seen || 0) - ((a.uses || 0) + (a.seen || 0)) || (b.updated || "").localeCompare(a.updated || ""))
        .slice(0, 5)
        .map((e) => ({ q: e.q, a: e.a.slice(0, 1400) }));
    },

    // Step 1 of setup: structure the resume.
    async readResume(settings, resumeText) {
      const user = `Today is ${new Date().toISOString().slice(0, 10)}. Read this resume and return this JSON:
{
 "profile": {"first_name":"","preferred_name":"","last_name":"","email":"","phone":"","address1":"","city":"","state":"full state name","state_abbr":"2 letters","zip":"","country":"","linkedin":"full URL","github":"full URL","portfolio":"full URL","school":"most recent school","degree":"e.g. Bachelor of Science","major":"","concentration":"","grad_month":"month name","grad_year":"YYYY","gpa":"only if stated","current_company":"most recent employer","current_title":"most recent title","years_experience":"whole number estimated from the dates","languages":"only if stated, comma separated"},
 "experience": [{"title":"","company":"","location":"","start":"","end":"","summary":"one sentence from the resume bullets"}],
 "skills": ["up to 20 skills, most important first"],
 "target_roles": ["3-6 job titles this person is clearly qualified for and likely seeking"],
 "keywords": ["6-12 short job-title words and phrases for matching postings, lowercase"],
 "tracks": [{"id":"main","label":"short name of their main field","keywords":["lowercase words"]}, "...add up to 2 more ONLY if the resume clearly supports a second distinct field, ids alt1/alt2"],
 "searches": [["button label","job-board search query"], "...5 to 7 searches; include one for their city if known and one for remote"],
 "facts": "a factual summary of the whole resume as short bullet lines: education, every role with its real accomplishments and numbers, projects, skills, certifications, languages, awards. Keep every concrete number and name. No opinions."
}

RESUME:
${resumeText.slice(0, 16000)}`;
      return parseJSON(await call(settings, user, { system: READER, maxTokens: 4000 }));
    },

    // Step 2 of setup: starter answers and a cover letter, from the facts only.
    async writeBank(settings, { facts, name, contact, questions }) {
      const user = `Write starter job-application answers for ${name} in first person, using ONLY these facts. Use {company} and {role} as placeholders where the employer or job title would go. Plain text, no markdown, no em dashes. "short" must be at most 600 characters and "long" at most 1,200 characters (count spaces). If the facts don't support a question well, write an honest answer from the closest real experience; never invent.

Return JSON: {"answers": {${questions.map((q) => `"${q.key}": {"short":"","long":""}`).join(", ")}}, "cover_letter": "three short paragraphs starting with \\"Dear {company} Hiring Team,\\" about the {role} position, ending with:\\nSincerely,\\n${name}${contact ? "\\n" + contact : ""}"}

QUESTIONS:
${questions.map((q) => `- ${q.key}: ${q.title}`).join("\n")}

FACTS:
${facts.slice(0, 12000)}`;
      return parseJSON(await call(settings, user, { system: READER.replace("You read resumes and return strict JSON.", "You write truthful job-application answers and return strict JSON."), maxTokens: 7000 }));
    },

    async draftAnswer(settings, { question, limit, job, jobText, starter, examples }) {
      limit = limit || 1200;
      const ex = (examples || []).length ? "THEIR OWN PAST ANSWERS (true; match this voice; {company}/{role} were other employers):\n" + examples.map((e, i) => `${i + 1}. Q: ${e.q}\nA: ${e.a}`).join("\n\n") + "\n\n" : "";
      const user = `${ex}${jobBlock(job, jobText)}

APPLICATION QUESTION: ${question}
CHARACTER LIMIT: ${limit}
${starter ? "Their approved starting answer (reuse its facts, tailor it to this job and question):\n" + starter : ""}
Write the answer now.`;
      const out = await call(settings, user, { maxTokens: Math.min(2000, Math.ceil(limit / 2.5) + 200) });
      return /^NEEDS_YOU$/.test(out.trim()) ? "NEEDS_YOU" : clampText(out, limit);
    },
    async refine(settings, { text, instruction, limit, job }) {
      const user = `${jobBlock(job)}

Rewrite this answer. Instruction: ${instruction || "Tighten it, make it more specific and concrete, keep every fact true."}
CHARACTER LIMIT: ${limit || 1200}

ANSWER:
${text}`;
      return clampText(await call(settings, user, { maxTokens: 1200 }), limit);
    },
    async coverLetter(settings, { job, jobText, template }) {
      const user = `${jobBlock(job, jobText)}

Write a one-page cover letter (3 short paragraphs, under 2,100 characters) for this job. Start with "Dear ${job ? job.employer : "Hiring"} Hiring Team," and end with this exact signature block:
${CTX.signature}

${template ? "Use this template as the base and tailor paragraphs 1 and 3 to the job:\n" + template : ""}`;
      return (await call(settings, user, { maxTokens: 1500 })).replace(/—/g, ", ");
    },
    async test(settings) {
      return call(settings, "Reply with exactly: OK", { maxTokens: 10, system: "You are a connection test." });
    }
  };

  root.JPS_AI = AI;
})(typeof self !== "undefined" ? self : globalThis);
