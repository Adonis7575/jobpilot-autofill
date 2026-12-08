# JobPilot

**Upload your resume once. JobPilot fills out job applications for you.**

JobPilot is a free Chrome extension for job hunting. It reads your resume and sets itself up around you. Then, on any job application, you click **Fill this page** and it fills in your name, contact info, education, work history and links, and attaches your resume.

If you add a Claude or ChatGPT API key, it also writes the essay questions ("Why do you want to work here?", "Tell us about a challenge you faced") using only what's on your resume.

**It never clicks Submit.** You read everything and submit it yourself.

---

## Download and install (about 3 minutes)

You need **Google Chrome** on a computer. Other browsers and phones aren't supported.

### 1. Download

Click the green **Code** button near the top of this page, then **Download ZIP**.

### 2. Install

**Windows**

1. Right-click the downloaded zip file and choose **Extract All…**, then **Extract**.
2. Open the extracted folder and double-click **`Install JobPilot.bat`**.
   - If Windows shows "Windows protected your PC", click **More info** → **Run anyway**.
   - The installer copies JobPilot to a permanent spot on your computer, adds a **JobPilot** icon to your desktop, and opens Chrome's extensions page.
3. In that Chrome window:
   1. Turn on **Developer mode** with the switch in the top right.
   2. Click **Load unpacked** in the top left.
   3. Click the address bar at the top of the folder window, press **Ctrl+V** (the installer already copied the folder location), press **Enter**, then click **Select Folder**.

**Mac**

1. Double-click the downloaded zip to unzip it, then move the folder somewhere permanent, such as Documents. Don't delete it afterward: Chrome runs JobPilot from this folder.
2. In Chrome, go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder (the one that contains `manifest.json`).
4. Optional: drag `Open JobPilot.html` to your Dock to open the dashboard quickly.

### 3. Pin it

Click the puzzle-piece icon in Chrome's toolbar, then the pin next to **JobPilot**, so its icon is always one click away.

---

## Setup: just upload your resume

JobPilot opens to **Setup** by itself.

1. **Optional, but recommended: paste an AI key.** Choose **Claude** or **ChatGPT** and paste your API key. With a key, AI reads your resume more accurately, writes your starter answers and a cover letter, and writes essay questions on applications for you.
   - Claude key: [console.anthropic.com](https://console.anthropic.com/settings/keys)
   - ChatGPT key: [platform.openai.com/api-keys](https://platform.openai.com/api-keys)
   - A ChatGPT Plus or Claude Pro subscription is **not** an API key. API use is billed separately by the provider, usually a few cents per application.
2. **Drop in your resume** as a PDF, Word (.docx) or .txt file, or paste the text.
3. **Check what it found.** Fix anything wrong on the **Profile** tab. Every field there is editable, including your **work history**: fix a role, add one the resume reader missed, remove one, or move roles up and down. AI-written answers use your edited work history.
4. **Answer the few questions only you can answer:** work authorization, visa sponsorship, relocation, start date, pay and the optional demographic (EEO) questions. You only do this once. JobPilot never guesses these.

That's it. To set it up from a newer resume later, open **Setup** and click **Upload a different resume**.

---

## Applying for a job

1. Open the job application in Chrome. Sign in or create an account on the employer's site yourself.
2. Click the JobPilot icon, then **Fill this page**. The keyboard shortcut is **Alt+Shift+F**.
3. Look over the colors on the form:
   - 🟩 **Green:** filled from your profile.
   - 🟦 **Blue:** an essay answer. Read it.
   - 🟨 **Yellow:** double-check this one.
   - 🟥 **Red:** only you can answer this.
4. With an AI key, essay questions you don't have an answer for yet are written for you automatically. **✦ AI-tailor answers** rewrites all of them for this specific job.
5. Click Submit yourself, then **I submitted it** in JobPilot. It goes into your tracker with a reminder to follow up in a week.

On multi-page applications like Workday, click **Fill this page** again on each page.

### It learns your answers

When a form asks something JobPilot doesn't know and you type the answer yourself, it remembers your answer and fills it automatically next time. You can see, edit, turn off or delete everything it has learned on the dashboard's **Learned** tab.

### Finding jobs near you

On the **Find jobs** tab, set **where you want to work**:

- **City:** blank means it uses the city on your resume. Type another one, like `Denver, CO`, if you're moving.
- **Search radius:** 5, 10, 25, 50, 100 or 250 miles, or anywhere in the U.S.
- **Remote jobs:** include them, only show remote jobs, or leave them out.

The search buttons open **Indeed** and **LinkedIn** already filtered to your city and radius. The searches are picked from your resume, and you can type your own. **Handshake** opens too, but you set its location filter on Handshake itself.

Every job you save gets a fit score that counts the distance from you. Jobs inside your radius score higher, jobs outside it are flagged with how far away they are, and you can hide them. When you change your city or radius, every saved and queued job is re-scored. You can also change these settings in **Settings**.

### Keeping track of jobs

- **Any job site:** on a job posting, click the JobPilot icon, then **＋ Add this page to my queue**. You can also paste a link, and optionally a location, on the **Today** tab.
- **Handshake (college students):** log in to Handshake, then search from the **Find jobs** tab. On Handshake job pages, a JobPilot bar lets you queue a job in one click.
- **Today** shows what to apply to next, soonest deadline first. **Tracker** keeps your applications, confirmation numbers and follow-up dates, and can export them to a spreadsheet.

---

## Privacy and safety

- Everything stays in your own Chrome. There's no account and no server.
- Your resume goes only to the AI provider you picked, and only when you have a key. Without a key, nothing leaves your computer.
- JobPilot never clicks Submit, creates accounts, types passwords or solves CAPTCHAs.
- It never ticks consent, "I certify" or AI-disclosure boxes.
- It never guesses work authorization, sponsorship, citizenship, clearance, demographics, GPA or pay.
- To move to another computer, use **Settings → Export backup**. Backups leave out your API key.

## Updating to a new version

Download the new ZIP and install it the same way. On Windows, run **Install JobPilot.bat** again. Then click the reload arrow (↻) on the JobPilot card in `chrome://extensions`. Your profile, answers and tracker are kept.

## Troubleshooting

- **"Fill this page" does nothing:** reload the job page and try again. Some sites load the form inside a frame, and a reload helps.
- **The desktop icon says JobPilot isn't turned on:** you're in a different Chrome profile than the one where you loaded it. Switch profiles, or load it in this profile too.
- **The AI key test fails:** check that the provider matches your key. Claude keys start with `sk-ant-`. Also check that your API account has billing set up.
- **A scanned (image-only) PDF resume reads as empty:** use **Or paste the text instead** on the Setup page.

---

City locations come from [GeoNames](https://www.geonames.org/) (CC BY 4.0) and are looked up on your own computer. Resume reading for PDFs uses [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla, which is included under the Apache 2.0 license (see `vendor/pdfjs-LICENSE.txt`).
