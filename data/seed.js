/* JobPilot — starting data. Everything personal starts blank and is filled in from your resume
 * on the Setup screen; edits you make in the dashboard are saved on top of it. */
(function (root) {
  const SPRINT = { name: "Job search", perDay: 5, followUpDays: 7, days: [] };

  // Resume versions. Setup creates one ("main"); you can add up to two more on the Documents tab.
  const TRACKS = { main: { label: "Main resume" } };

  const EMPLOYERS = {};
  const JOBS = [];

  // status "resume" = read from your resume (check it); "you" = only you can answer, left blank on purpose.
  const PROFILE = {
    identity: {
      title: "Identity and contact",
      fields: {
        first_name: { label: "Legal first name", value: "", status: "resume" },
        preferred_name: { label: "Preferred name", value: "", status: "resume" },
        last_name: { label: "Last name", value: "", status: "resume" },
        email: { label: "Email (use on every portal)", value: "", status: "resume" },
        phone: { label: "Phone", value: "", status: "resume" },
        address1: { label: "Street address", value: "", status: "resume" },
        city: { label: "City", value: "", status: "resume" },
        state: { label: "State", value: "", status: "resume" },
        state_abbr: { label: "State (2-letter)", value: "", status: "resume" },
        zip: { label: "ZIP", value: "", status: "resume" },
        country: { label: "Country", value: "United States", status: "resume" }
      }
    },
    links: {
      title: "Links",
      fields: {
        linkedin: { label: "LinkedIn", value: "", status: "resume" },
        github: { label: "GitHub", value: "", status: "resume" },
        portfolio: { label: "Portfolio / website", value: "", status: "resume" }
      }
    },
    education: {
      title: "Education (most recent)",
      fields: {
        school: { label: "School", value: "", status: "resume" },
        degree: { label: "Degree", value: "", status: "resume", hint: "e.g. Bachelor of Science" },
        major: { label: "Major / field of study", value: "", status: "resume" },
        concentration: { label: "Concentration / minor", value: "", status: "resume" },
        grad_month: { label: "Graduation month (or expected)", value: "", status: "resume" },
        grad_year: { label: "Graduation year (or expected)", value: "", status: "resume" },
        gpa: { label: "GPA (exactly as on your transcript)", value: "", status: "you",
          hint: "Only filled from your resume if it lists one. Employers check transcripts, so make sure it matches." },
        enrolled_after: { label: "Still enrolled as a student next term?", value: "", status: "you", options: ["Yes", "No"],
          hint: "Many internships require current enrollment. Answer truthfully." }
      }
    },
    current: {
      title: "Current or most recent role",
      fields: {
        current_company: { label: "Employer", value: "", status: "resume" },
        current_title: { label: "Job title", value: "", status: "resume" },
        years_experience: { label: "Years of work experience", value: "", status: "resume", hint: "Estimated from the dates on your resume. Check it." },
        languages: { label: "Languages you speak", value: "", status: "resume", hint: "e.g. English, Spanish" }
      }
    },
    eligibility: {
      title: "Eligibility (only you can answer)",
      fields: {
        work_auth: { label: "Legally authorized to work in the U.S.?", value: "", status: "you", options: ["Yes", "No"] },
        sponsorship: { label: "Will you now or in future need visa sponsorship?", value: "", status: "you", options: ["No", "Yes"] },
        citizenship: { label: "Citizenship status", value: "", status: "you", options: ["U.S. citizen", "U.S. permanent resident", "Other"] },
        us_person: { label: "U.S. person (export control / ITAR)?", value: "", status: "you", options: ["Yes", "No"] },
        clearance: { label: "Security clearance (held or eligible)", value: "", status: "you", options: ["None, but eligible", "None", "Active clearance"] },
        relocate: { label: "Willing to relocate?", value: "", status: "you", options: ["Yes", "No", "Depends on location"] },
        start_date: { label: "Earliest start date", value: "", status: "you", hint: "e.g. January 11, 2027 or May 2027" },
        end_date: { label: "Latest end date / available through (internships)", value: "", status: "you" },
        pay: { label: "Hourly or annual pay expectation", value: "", status: "you", hint: "Many forms accept \"Open / negotiable\"." },
        age18: { label: "At least 18 years old?", value: "", status: "you", options: ["Yes", "No"] },
        source: { label: "How did you hear about us (default answer)", value: "", status: "you", hint: "e.g. LinkedIn, Handshake, Company website" }
      }
    },
    eeo: {
      title: "Voluntary EEO (keep these the same everywhere)",
      fields: {
        gender: { label: "Gender", value: "", status: "you", hint: "Your choice, or \"Decline to self-identify\"." },
        hispanic: { label: "Hispanic or Latino?", value: "", status: "you" },
        race: { label: "Race / ethnicity", value: "", status: "you" },
        veteran: { label: "Veteran status", value: "", status: "you" },
        disability: { label: "Disability status", value: "", status: "you" }
      }
    },
    references: {
      title: "References",
      fields: {
        ref1: { label: "Reference 1 (name, title, email, phone)", value: "", status: "you" },
        ref2: { label: "Reference 2", value: "", status: "you" },
        ref3: { label: "Reference 3", value: "", status: "you" }
      }
    }
  };

  const SKILLS = { main: [] };
  const EXPERIENCE = [];
  const FACTS = "";

  // Answer bank. Setup writes these from your resume (with an AI key); {company} and {role} are swapped in per job.
  const ANSWERS = {
    why_company: {
      title: "Why this company / why this role",
      match: ["why .*(company|us|join|interest|apply|want to work)", "why are you interested", "what interests you", "why do you want", "motivat", "why this (role|position|internship|program)"],
      short: "", long: "", approved: false
    },
    project_proud: {
      title: "A project or accomplishment you're proud of",
      match: ["project.*(proud|favorite|recent|describe|tell)", "(proud|favorite).*(project|work|accomplish)", "something you('ve| have) built", "technical project", "accomplishment"],
      short: "", long: "", approved: false
    },
    leadership: {
      title: "Leadership",
      match: ["leader", "led a", "took (the )?initiative", "managed (a|people|team)", "influence"],
      short: "", long: "", approved: false
    },
    technical_challenge: {
      title: "A challenge or problem you solved",
      match: ["challeng", "difficult", "obstacle", "problem you (solved|faced)", "debug", "overcame", "complex"],
      short: "", long: "", approved: false
    },
    teamwork: {
      title: "Teamwork / collaboration",
      match: ["team", "collaborat", "work(ed)? with others", "conflict", "disagree"],
      short: "", long: "", approved: false
    },
    goals: {
      title: "Career goals",
      match: ["goal", "career", "five years", "5 years", "future", "aspir", "long[- ]term", "hope to (gain|learn)", "what do you want to learn"],
      short: "", long: "", approved: false
    },
    about_me: {
      title: "Tell us about yourself",
      match: ["about yourself", "introduce yourself", "describe yourself", "personal statement", "summary", "background", "tell us (a little )?about you"],
      short: "", long: "", approved: false
    },
    interest_statement: {
      title: "Statement of interest / relevant experience",
      match: ["statement of interest", "research interest", "why (this|the) (fellowship|program|research)", "describe your interest", "relevant (experience|coursework)"],
      short: "", long: "", approved: false
    }
  };

  const COVER_LETTER = "";

  const SETUP = [
    { id: "resume", label: "Upload your resume and check what it found", hint: "Setup tab." },
    { id: "eligibility", label: "Answer the eligibility questions (authorization, sponsorship, relocation, dates, pay)", hint: "Profile tab." },
    { id: "eeo", label: "Pick your EEO answers once (or \"Decline to self-identify\")", hint: "Profile tab." },
    { id: "references", label: "Add references if your applications ask for them", hint: "Profile tab." },
    { id: "answers", label: "Read and approve your starter answers", hint: "Answers tab." },
    { id: "apikey", label: "Optional: add an AI key for tailored answers", hint: "Settings tab." },
    { id: "jobs", label: "Add your first jobs (from Handshake, or paste a link)", hint: "Today tab." }
  ];

  root.JPS_SEED = { SPRINT, TRACKS, EMPLOYERS, JOBS, PROFILE, SKILLS, EXPERIENCE, FACTS, ANSWERS, COVER_LETTER, SETUP };
})(typeof self !== "undefined" ? self : globalThis);
