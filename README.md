# StudyPilot

Live at https://study-pilot-kohl.vercel.app, with the API under [/backend/health](https://study-pilot-kohl.vercel.app/backend/health).

StudyPilot is an attention-aware study assistant that turns an uploaded PDF or text file into short study sections, then adapts how each section is presented when your focus starts to slip. It can show the material as plain reading with narration, flashcards, quizzes, mind maps or a small matching game, and a study agent in the corner answers questions about the document with citations back to the source.

This repository is a port of [StudyBuddy.AI](https://github.com/PuneethRegonda/studybuddy.ai), and the goal of the port is to run the whole app on free tiers. The original project calls the paid Anthropic API and ships PyTorch for embeddings, so the work in [ROADMAP.md](ROADMAP.md) swaps those pieces for free providers and lighter libraries one step at a time.

## Credits

StudyBuddy.AI was designed and built by Mahesh Cheekuri, Puneeth Regonda, Siri Chandana Uppula and Sunil Vurandur as their MS Software Engineering capstone at San Jose State University in May 2026. All of the original application code comes from their repository, and StudyPilot keeps their work under the same MIT license.

## How it works

Focus tracking runs entirely in the browser with MediaPipe Face Mesh, so no camera frames ever leave your device. The browser combines eye aspect ratio, gaze direction, blink rate and head pose into a smoothed focus score, and a small predictor looks about thirty seconds ahead to catch a drop before it happens. The score you see comes from a focus model in `app/lib/focus-detection/focus-model.ts` that also reads how you behave on the page, so it works without a camera too. It combines four parts, each from 0 to 100, as a weighted mean of the parts that are present. The camera score weighs 4, time since your last key press, click, scroll or touch weighs 2 (full marks for 45 seconds of quiet reading, falling to 15 at three minutes), your scrolling pace against the expected reading time at 230 words a minute weighs 1, and the speed and accuracy of your last six quiz and game answers weigh 1 (an answer in under a second and a half counts as a guess). With the camera off, the activity part carries half the score, and a stretch of 90 seconds with nothing moving on the page shows as idle, which is how a phone check looks. A longer trend over 90 seconds catches a slow drift that the thirty second predictor misses. People read, blink and hold their eyes differently, so during the first two minutes of your first session (time on another tab or on a break does not count) the dashboard learns your own baseline in `app/lib/focus-detection/focus-baseline.ts`. It takes your reading pace from how far you scroll and how long it takes, and with the camera on it also takes your usual eye openness, where your irises rest when you look at the screen, and your blink rate after a minute of watching. The pace then replaces the 230 words a minute, and the camera parts replace the five second calibration and the fixed rate of 17 blinks a minute, so a slow careful reader is not marked as stalled and a fast one is not marked as skimming. Every value stays inside fixed limits (100 to 500 words a minute, 4 to 40 blinks), the baseline is kept only in this browser, and any part that could not be measured, such as the camera parts when the camera was off, is learned in a later session. The focus panel shows the pace it learned and a Relearn button that forgets the baseline and starts again. The camera cannot see what is on your screen, so time on another tab or app counts as lost focus. When the tab is hidden or the browser window loses focus, the score drops to 0 straight away, the stretch is timed as time away, and the camera score takes over again once you are back. When a session starts, the page offers focus reminders once (the browser is never asked for notification permission on page load). With reminders on, 20 seconds on another tab or app sends one notification that names the material and says the session is paused, and clicking it brings the study tab back. One gentle second reminder follows two minutes later and nothing after that, and no reminder is sent during a break, after the session ends or when the "Remind me to come back" switch in the sidebar is off. When notifications are refused or not supported, the tab title flashes and the favicon gets a badge instead. iPhone and iPad Safari only show web notifications for sites added to the home screen, so in a normal Safari tab you get the flashing title. Coming back after 20 seconds or more shows how long you were away and offers a short recap of where you were, which is only written (one model call) if you ask for it.

When the score falls, an adaptive state machine in `app/lib/adaptive-engine` makes every focus decision on the dashboard, whether that is a check-in for an idle student, a switch to another study tool or a break. It shows one suggestion at a time with a 90 second quiet spell after each, waits longer after every dismissal in a row (2, 4, 8 and then 16 minutes), and makes at most four suggestions in half an hour. It also compares focus before and after each switch made while focus was low, keeps the results in this browser under `sp-focus-switches`, and passes what it learned to the backend, which weighs it against the kind of section, the focus trend and how long the student has studied, and offers a break instead after a long steady decline. Each section moves through the stages of not started, reading, read, tested and mastered, and quiz results feed a per-concept mastery view in the knowledge graph.

The Flask backend splits documents into sections, generates and caches the flashcards, quizzes and mind maps for each one, and stores sessions, focus events and chat history in SQLite. While a document is open the dashboard keeps one focus reading every 15 seconds and sends them in batches with the study mode switches, times each stretch away from the screen (the camera losing you, a hidden tab, another app in front or the "Still with us?" prompt) as one distraction and, once the focus model has given a reading, as a focus of 0 for every 15 seconds away (at most 40 readings per stretch), and ends the session when you press End session, open another material or close the page. The session routes check what they store because the site is public, so scores are clamped to 0 to 100, a batch holds at most 120 entries and an ended session takes no more readings. Routine agent decisions such as welcomes, section completion and prerequisite checks come from a deterministic engine, which keeps language model calls for content generation and free-form chat.

## Running it locally

You need Node.js 20 or newer and Python 3.9 or newer. Anything that generates content also needs a free `GROQ_API_KEY` from console.groq.com or a free `GEMINI_API_KEY` from aistudio.google.com. Groq is tried first and Gemini takes over when Groq fails or has no key.

Install the frontend dependencies from the repository root and start the dev server, which listens on http://localhost:3000 by default.

```bash
npm install
npm run dev
```

In a second terminal, create a virtual environment for the backend, install its requirements and copy the example environment file.

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env    # then put your Groq or Gemini key in .env
python3 main.py
```

The pages and the API both start without a model key, but uploads, generated content and chat need one. Without a key, or when every provider is rate limited, those routes answer HTTP 503 with `"reason": "model_unavailable"` and the dashboard shows the reason in the agent card, along with the backend's explanation when a file is refused for its type or size.

To confirm the install worked before you start the server, run `python3 check_imports.py` in the same folder. It imports every backend module and prints which ones failed and why. Every module should print `ok`, because none of the requirements pull in PyTorch or a separate vector database any more.

### Language model providers

Every prompt the backend sends goes through `backend/llm.py`, which talks to Groq and Gemini over their plain HTTP APIs. Providers are tried in the order given by `LLM_PROVIDERS`, a provider without a key is skipped, and when one fails or returns an empty reply the next one takes the request. Groq cannot read PDF files, so for a PDF the text layer is extracted first, and a scanned PDF or one longer than `LLM_PDF_TEXT_LIMIT` goes straight to Gemini, which reads PDFs natively. All settings live in `backend/.env`.

| Setting | Default | What it does |
| --- | --- | --- |
| `GROQ_API_KEY` | empty | Free key from console.groq.com |
| `GEMINI_API_KEY` | empty | Free key from aistudio.google.com |
| `LLM_PROVIDERS` | `groq,gemini` | Order in which providers are tried |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Model used on Groq |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model used on Gemini |
| `GROQ_REASONING_EFFORT` | `low` | Reasoning effort for the gpt-oss models on Groq |
| `LLM_TIMEOUT_SECONDS` | `60` | Timeout for each request |
| `LLM_PDF_TEXT_LIMIT` | `60000` | Most characters of PDF text sent to Groq |
| `GROQ_API_URL` | Groq's chat completions address | Only CI changes it, to point at `fake_model_server.py` |

Both keys are on free tiers. Groq's rate limits page listed 10 requests and 8K tokens per minute and 100 requests and 200K tokens per day for `openai/gpt-oss-120b` on 2026-12-15, down from 30 and 1,000 requests earlier. It calls them the Developer plan base limits and shows the exact limits for an account only at console.groq.com/settings/limits. Groq also sends the account's daily requests and tokens per minute with every reply, and the LLM smoke test prints them. Every response that called a model carries an `X-Model-Usage` header with the calls and tokens it spent, and the study check after each deploy prints the totals per provider in the workflow log. Gemini publishes its free tier limits only in Google AI Studio, so check them there. The Gemini default is the stable `gemini-3.5-flash-lite` rather than the `gemini-flash-latest` alias, which now points at a preview model that answered 503 and timed out in the first smoke test runs.

After setting a key, run `python3 smoke_llm.py` inside `backend/` to send one short prompt to each provider separately. It prints the model, the response time and the token counts for each one, marks a provider without a key as skipped, and exits with a nonzero code if any provider that has a key fails. Use `--provider gemini` to check a single provider and `--json-mode` to confirm that JSON replies parse. A provider that answers HTTP 503 because the model is overloaded is retried twice and then listed as busy, which does not fail the run, since the key and model name were accepted. The LLM smoke test workflow runs the script every day with the repository secrets and on every push that changes `llm.py`. Each run sends real requests, so it uses a small slice of your free quota.

### Keeping visitors inside the free tiers

The live site is public, and every generated flashcard set, quiz, mind map, game, chat reply and upload is paid for out of the free Groq and Gemini allowances. `backend/model_budget.py` checks its limits before each model call. One visitor may make 6 model calls a minute (`MODEL_CALLS_PER_MINUTE_PER_CLIENT`) and 40 a day (`MODEL_CALLS_PER_DAY_PER_CLIENT`), and all visitors together may spend 120,000 input and output tokens a day (`MODEL_TOKENS_PER_DAY`), which leaves room under Groq's 200K tokens a day. Each instance also sends at most 8 requests a minute and 60 a day to Groq (`GROQ_CALLS_PER_MINUTE`, `GROQ_CALLS_PER_DAY`) and the same to Gemini (`GEMINI_CALLS_PER_MINUTE`, `GEMINI_CALLS_PER_DAY`). When a provider's share is used up the next one takes the call, and visitors are refused only when none is left. Content served from the cache costs nothing and is not counted. A refused call answers HTTP 429 with `"reason": "rate_limited"`, a `limit` of `client_minute`, `client_day`, `daily_tokens`, `provider_minute` or `provider_day` and a `Retry-After` header, and the dashboard shows the explanation in the agent card or the assistant chat. The counts live in memory, so each Vercel function instance keeps its own, and visitors are told apart by the address Vercel sends in `X-Real-IP`, which is trusted only when the `VERCEL` variable is set. Set any limit to 0 to turn it off, or set the repository variables of the same names to change them on the next deploy.

Each request is also kept small enough for Groq's 8K tokens a minute, because a request over it is refused by Groq and then spends Gemini's daily allowance instead. `backend/prompt_limits.py` cuts the section text for flashcards, quizzes, mind maps and games to 12,000 characters (`MODEL_STUDY_TEXT_CHARS`, about 3,000 tokens), refuses a chat message over 2,000 characters with HTTP 400 and `"reason": "too_long"` (`MODEL_CHAT_MESSAGE_CHARS`, and the chat box stops at the same length), and sends the agent only the newest chat turns that fit in 6,000 characters and 12 turns (`MODEL_CHAT_HISTORY_CHARS`, `MODEL_CHAT_HISTORY_TURNS`). Titles, concept names and numbers from the browser are trimmed or clamped as well. When a request names a section that is stored for its document, the generators read the stored text and ignore the text the browser sent, so nobody can put cards made from other text into the cache that every student of that document is served.

An upload is read in parts. `backend/document_parts.py` cuts the text at headings, paragraphs, tables and code blocks into parts of up to 6,500 characters (about 1,600 tokens), and `backend/document_processor.py` sends them one after another with at most 4,096 tokens of reply each, so a part fits Groq's minute. `GROQ_TOKENS_PER_MINUTE` (7,600) books the prompt and the longest reply before each call and corrects the number afterwards, and a call that does not fit the rest of the minute goes to Gemini without asking Groq. A document makes at most six parts, so a longer one gets larger parts (up to 20,000 characters, taken by Gemini), and anything past about 120,000 characters is left out with a note at the end of the last section. PDF text is read with pypdf, and only a scanned PDF without a text layer is sent whole to Gemini.

### Study tools that fit the material

The upload call also names the kind of each section (math, science, programming, history and humanities, language, business, a step by step procedure, or general) and how hard it is, so this spends no extra model call. The kind shows as a tag in the study path and picks the prompts in `backend/study_prompts.py`. Math gets worked problems, programming gets snippets to predict, history gets causes and dates, languages get words in context, and the game for a procedure asks for its steps in order. The assistant hears the kind and level too. The **Write for** setting in the sidebar picks the reader (younger student, high school, college or adult learner) for new uploads, study tools and answers, and is remembered in the browser. Each reader has a separate cached copy of the study tools.

### Key ideas and visuals

The upload call also writes a key ideas card for each section (the big idea, key terms, a worked example and a common misconception) and may add one visual. Comparisons are Markdown tables, processes, cycles and timelines are Mermaid diagrams, and numbers from the material are charts. `backend/study_visuals.py` checks all of it before it is stored. A diagram may only be one of four known types with no links, scripts or styles, and a chart is dropped when it holds a number the material does not. A diagram that cannot be drawn shows its description instead, on the backend's check or when Mermaid refuses it in the browser.

Selecting a passage in the reading view offers a simpler explanation, an analogy, a worked example or a diagram from the assistant. Picking a concept in the sidebar opens the section that teaches it and lists the concepts it builds on.

### Starting the API

The API listens on http://127.0.0.1:5005, which matches `BACKEND_API_URL` in `app/lib/constants.ts`. The first document you index downloads the all-MiniLM-L6-v2 embedding model (about 80 MB), so that upload takes noticeably longer than the ones after it.

Retrieval vectors are stored in the same SQLite database as everything else, in the `chunk_embeddings` table. If your database holds documents uploaded before the backend moved off ChromaDB, Deep Search will find nothing in them until they are embedded again. Stop the server and run the reindex script once inside `backend/`, after which the old `backend/chroma_db` folder can be deleted.

```bash
python3 reindex_rag.py --dry-run    # list documents that have no vectors yet
python3 reindex_rag.py              # embed them
python3 reindex_rag.py --all        # rebuild every document, for example after changing EMBEDDING_MODEL
```

### Origins and upload limits

The API only answers browsers on the origins listed in `FRONTEND_ORIGIN`, which defaults to `http://localhost:3000`. Open the dev server at that address rather than 127.0.0.1, or list both, separated by commas. The deployed backend sets it to the Vercel address of the frontend.

Uploads must be a PDF, a plain text file or a Markdown file, and the content has to match the extension, so a file renamed to `.pdf` or a binary saved as `.txt` is refused with a 415 before anything is sent to a model. Requests larger than `MAX_UPLOAD_MB` (10 by default) get a JSON 413. Both settings live in `backend/web_config.py` and are read from `backend/.env`.

### Running the tests

The backend tests use pytest and mock every network call, so they need no keys. Run them inside `backend/` after installing `requirements-dev.txt`.

```bash
pip install -r requirements-dev.txt
python3 -m pytest -q
```

The frontend tests use Vitest and cover the browser logic that decides what the student sees, which means the blink, gaze and composite focus scoring, the combined focus model (replayed against synthetic traces of a focused reader, a slow drift, a tab switch and a phone check), the personal baseline (slow and fast readers, time away, idle time and camera frames), the focus prediction, the adaptive state machine with its cooldowns and switch memory, and the focus timeline in the session report. Run them from the repository root together with the type check.

```bash
npm test
npm run typecheck
npm run lint
```

The CI workflow runs both suites, ESLint, the import check, the MediaPipe version check and a production build on every push and pull request, and it also installs the Vercel function's packages on their own, serves `api/index.py` the way Vercel runs it and calls it the same way the live check does.

### Deploying to Vercel

The site and the backend share one free Vercel project. Every push to main runs the Deploy workflow, which runs the backend tests and the frontend typecheck, lint and tests, then publishes with the `VERCEL_TOKEN` repository secret. The Next.js pages are built with `NEXT_PUBLIC_BACKEND_URL=/backend`, and `vercel.json` sends every `/backend/...` request to the Python function in `api/index.py`, which serves the Flask app with the `/backend` prefix stripped, so the routes are the same as on the local dev server. Vercel installs the function's packages from the root `requirements.txt`, which must match `backend/requirements.txt` without gunicorn, and a test checks that. The workflow passes `GROQ_API_KEY`, `GEMINI_API_KEY` and the optional Turso secrets to the function, plus `GROQ_MODEL`, `GEMINI_MODEL`, `LLM_PROVIDERS` and `FRONTEND_ORIGIN` when those repository variables are set. After the deploy it loads the home and dashboard pages and calls `/backend/health`, `/backend/api/documents` and a CORS preflight on the live site, none of which reach a model, so a deploy spends none of the free tier quota.

Running inside a function changes a few defaults, all in `backend/web_config.py`. Only `/tmp` can be written, so the SQLite file and the speech audio go to `/tmp/studypilot` and the embedding model is downloaded to `/tmp/fastembed` on the first upload after a cold start. Vercel refuses request bodies over 4.5 MB, so `MAX_UPLOAD_MB` defaults to 4 there and a larger file gets the backend's own JSON 413. Text to speech answers with the audio inline as a data URL, capped at 4,000 characters, because the next request may reach another instance with its own `/tmp`. CORS also allows the site's own Vercel addresses from the `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_BRANCH_URL` and `VERCEL_URL` system variables. The live site keeps its documents in Turso (see the durable storage section below), so uploads stay put between visits and across function instances. Without the Turso secrets, as in a fork or a preview, a document lasts only as long as the function instance that stored it. The dashboard also keeps a copy of each upload and its section progress in the browser (the last five documents, up to about 1.5 MB). When the backend no longer lists a document, returns no sections for it or refuses a progress update or a new session for it, the dashboard sends that copy to `POST /api/documents/<id>/restore` and tries again. The route stores the document, its sections, their progress and its knowledge graph again and indexes it for RAG, which needs no model call, and it leaves a document that is still stored untouched. Generated flashcards, quizzes and chat history are not part of the copy, so they are made again when asked for. This is also how documents uploaded before Turso was set up reach it. Those only ever lived in a function's `/tmp`, so the backend has nothing left to copy, and each one moves into Turso the first time its student opens the dashboard in the browser that holds the copy.

Deleting a material records its id in the `deleted_documents` table, even when the backend had already lost the document. A restore of that id answers 410 with `"reason": "deleted"`, and the dashboard then drops its copy, so a second browser or device that still holds one cannot bring a deleted material back. The live checks prove this after every deploy by asking to restore one of the notes they just deleted.

The function's packages take about 250 MB, under Vercel's 500 MB limit for Python functions. The `vercel-function` CI job installs only those packages, fails if they pass 450 MB, serves `api/index.py` the way Vercel runs it and calls it with the same check as the deploy. The backend first targeted a Hugging Face Docker Space, but Hugging Face now answers 402 Payment Required and asks for a PRO plan for Docker Spaces, so it moved to Vercel.

### Durable storage with Turso

`database.py` picks the database in a fixed order. It uses `DATABASE_URL` when that is set, then a Turso database when `TURSO_DATABASE_URL` is set, and otherwise the local file `backend/studybuddy.db`. Turso speaks the libsql dialect of SQLite, which the backend reaches through the pinned `sqlalchemy-libsql` driver, and the URL Turso prints (such as `libsql://study-pilot-you.turso.io`) can be pasted in as it is. The Deploy workflow passes both Turso secrets to the Vercel function, and the live check then expects `/health` to report `"storage": "durable"` instead of `"container"`.

The Turso free plan allows 100 databases, 5 GB of storage, 500 million row reads and 10 million row writes a month. Turso blocks the database instead of billing once a limit is passed, and a study app with a handful of users stays far below these numbers. libsql checks foreign keys while Python's sqlite3 does not by default, so the local database now checks them too and every test behaves the same on both. The `backend-libsql` CI job runs the whole backend suite through the libsql driver against a local libsql server, which needs no Turso account and uses none of its quota. You can do the same locally by pointing `TEST_DATABASE_URL` at a libsql server or file, for example `TEST_DATABASE_URL=sqlite+libsql:////tmp/test.db python3 -m pytest -q`, because the tests drop and recreate every table in that database.

### Checking the live site

The Live check workflow runs once a day and makes the same page loads and API calls as the check after each deploy. It uses the `SITE_URL` repository variable when that is set and otherwise asks the Vercel API for the production address of the `study-pilot` project with `VERCEL_TOKEN`. A failed run means something on the public link broke. It calls no model, so it costs none of the free tier quota, and until `VERCEL_TOKEN` is saved it only leaves a notice that nothing is live yet. Run `SITE_URL=https://... python live_check.py site` inside `backend/` to do the same check by hand, or `BACKEND_URL=http://127.0.0.1:5005 python live_check.py api` against the local dev server. Both runs also ask the backend to read one short sentence aloud through Edge TTS, which needs no key, and then open the site in headless Chromium with `scripts/browser-check.mjs`. That browser check follows the home page to the dashboard, waits for the document list and opens the upload dialog. It fails on any uncaught script error or failed request to the site or its backend, and it keeps a screenshot as the `browser-check` artifact of the run. It ignores camera errors, because the headless browser has no camera. To run it by hand, install Playwright beside a copy of the script (`npm install --prefix /tmp/bc playwright@1.63.0`, then `npx playwright install chromium`) and run `SITE_URL=https://... node /tmp/bc/browser-check.mjs`.

The CI workflow also walks a student's whole path through the dashboard in headless Chromium with `scripts/browser-study.mjs`. It uploads a note through the upload dialog, opens the flashcards, quiz, mind map and game tabs, moves to the next section, asks the Study Assistant a question, uploads a second note and reloads the page. At the end it uploads a programming note and a recipe and checks the kind tag, code on a flashcard and the ordering game. With `LOSE_DATA_COMMAND` set, as CI does, it then empties the backend's database the way a fresh instance starts, reloads again and expects the dashboard to restore both notes. It fails on any uncaught script error, any 4xx or 5xx answer from the backend and any tab that never draws its content. The walk runs against a local copy whose backend sends its prompts to `backend/fake_model_server.py`, a stand-in for Groq that returns fixed replies of the right shape, so it needs no key and spends none of the free tier quota. To run it by hand, start `python fake_model_server.py 8799` in `backend/`, start the backend with `GROQ_API_KEY=fake GROQ_API_URL=http://127.0.0.1:8799/v1/chat/completions`, start the site, then run `SITE_URL=http://localhost:3000 BACKEND_URL=http://127.0.0.1:5005 node browser-study.mjs` from a folder with Playwright installed. The study check after each deploy also uploads its note a second time and restores it under a new id, so a second upload or a restore that fails on the live site turns the deploy red.

### A quick tour

1. Open http://localhost:3000 and click **Add material** to upload a PDF, text or markdown file.
2. Wait while the backend splits the document into sections and the agent introduces the material.
3. Read a section and click **Done with this section** so the agent can offer a quiz or move you along.
4. Allow camera access if you want focus tracking, and the agent will suggest a new format whenever your focus drops.
5. Open the **Study Assistant** chat in the bottom right and switch between Quick answers and Deep Search, which cites the source passages.
6. Try commands such as `quiz me`, `flashcards`, `next section` or `mind map`, and check the sidebar for the knowledge graph.
7. Press End session in the sidebar to see the session report, with how long you studied, how often you stepped away, how many study modes you tried and, with the camera on, which mode kept you most focused. Closing the report starts a fresh session on the same material.

### Evaluating retrieval

The backend ships a small harness that compares retrieval augmented answers against answers built from the full document. You can drive it from the command line inside `backend/` with the ID of a document you have already uploaded.

```bash
python3 eval_harness.py generate <document_id>   # create test questions
python3 eval_harness.py run <document_id>        # run both answer modes
python3 eval_harness.py list <document_id>       # list past runs
python3 eval_harness.py detail <run_id>          # show one run in detail
```

The same actions are available over HTTP while the server is running.

```bash
curl -X POST http://127.0.0.1:5005/api/rag/reindex/<document_id>
curl -X POST http://127.0.0.1:5005/api/eval/generate-tests/<document_id>
curl -X POST http://127.0.0.1:5005/api/eval/run/<document_id>
curl http://127.0.0.1:5005/api/eval/runs/<document_id>
curl http://127.0.0.1:5005/api/eval/detail/<run_id>
```

The 39 MB demo video from the upstream project was not imported. If you want the video component to play something, copy `.env.example` to `.env.local` in the repository root and set `NEXT_PUBLIC_DEMO_VIDEO_URL` to an MP4 you host yourself, and leave it empty to keep the video hidden.

## Project layout

The Next.js frontend lives at the repository root and the Flask API lives in `backend/`.

```
app/
  dashboard/              dashboard page and view
  lib/
    focus-detection/      MediaPipe engine, signal processor, predictor, activity tracker, focus model, baseline
    adaptive-engine/      focus decision machine, its card wording and types
    constants.ts          backend URL used by the browser
  services/               API clients for content, sessions and the agent
  ui/
    agent/                inline agent card and chat with citations
    main-display/         renderers for text, quiz, flashcards, mind map and game
    modal/                upload dialog
    sidebar/              sources, section progress and knowledge graph
    studio-panel/         camera feed, focus display and focus chart
    session/              end of session report
components/ui/            shared shadcn/ui components
api/index.py              Vercel entry point that serves the Flask backend under /backend
vercel.json               Vercel settings for the Python function and the /backend rewrite
requirements.txt          packages Vercel installs for the function
backend/
  main.py                 builds the Flask app and registers the route blueprints
  routes/common.py        model helpers and the generated content cache
  routes/generation.py    upload, flashcard, quiz, mind map and mini game routes
  routes/documents.py     document, knowledge graph and section progress routes
  routes/sessions.py      study session, focus, distraction and analytics routes
  routes/agent.py         agent chat, history, recap and decision routes
  routes/media.py         text to speech and the audio files it serves
  routes/evaluation.py    RAG evaluation and reindex routes
  json_reply.py           reads JSON from model replies and request bodies
  web_config.py           CORS origins, upload size limit and upload type checks
  prefix.py               serves the app under /backend on Vercel
  live_check.py           loads the live site and calls its API without a model
  study_kinds.py          kinds of material, levels and audiences
  study_prompts.py        study tool prompts for each kind of material
  llm.py                  Groq and Gemini provider module with fallback
  model_budget.py         per visitor and daily limits on model calls
  smoke_llm.py            live check that each provider answers
  check_imports.py        imports every module to catch missing packages
  database.py             SQLAlchemy models stored in SQLite
  document_parts.py       cuts a long document into parts that fit the free tiers
  document_processor.py   turns PDFs and text into structured sections
  study_visuals.py        checks key ideas, diagrams and charts before they are stored
  study_agent.py          chat agent with full context and RAG modes
  agent_engine.py         deterministic decisions for the study agent
  rag_pipeline.py         chunking, embeddings, vector store and retrieval
  eval_harness.py         compares RAG answers against full context answers
  knowledge_graph.py      concept extraction for the knowledge graph
```

The upstream repository also holds Word reports, planning notes, contribution logs and the scripts that generated them. Those files are about the capstone write-up rather than the app, so they were left out of this port.

## License

StudyPilot is released under the MIT License that came with the original project, and the full text with the original copyright notice is in [LICENSE](LICENSE).
