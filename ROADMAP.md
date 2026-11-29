# StudyPilot Roadmap

StudyPilot is a port of [StudyBuddy.ai](https://github.com/PuneethRegonda/studybuddy.ai) that aims to run entirely on free tiers. Each session finishes a whole item when it can, and items stay split into steps so progress is easy to follow. The Live link section comes before everything else, because bugs are easier to find and fix while a link is up.


## Live link

Live link: not deployed yet. The backend goes to a Hugging Face Docker Space and the frontend goes to Vercel, both deployed from GitHub Actions with repository secrets, so nothing is deployed by hand.

- [ ] Put StudyPilot on a free live link.
  - [x] a. Add a workflow that runs `backend/smoke_llm.py` with the `GROQ_API_KEY` and `GEMINI_API_KEY` repository secrets, so a key or model name that stops working shows up as a failed run.
  - [x] b. Upgrade Next.js 15.3.1 to a patched release before the site is public. This was item 6. Now on 15.5.29, the maintained 15.x line, which npm audit no longer flags.
  - [x] c. Lock CORS to `FRONTEND_ORIGIN` and add the upload type and size checks, which were steps e and f of item 4, because a public backend needs both.
  - [ ] d. Add a backend Dockerfile for a Hugging Face Docker Space that downloads the fastembed model at build time and serves the app with gunicorn on port 7860. Add a workflow that pushes it with `HF_TOKEN` and copies the provider keys into the Space secrets. The Dockerfile, `deploy_space.py` and the Deploy backend workflow are in place and tested, and the runs so far stopped only because the `HF_TOKEN` secret is missing. A CI job now builds the same image, starts it as user 1000 the way Spaces do and runs the live check against it, which caught that the app could not create its SQLite file in a root-owned /app. Tick this once a deploy run goes green.
  - [ ] e. Deploy the frontend to Vercel from a workflow with `VERCEL_TOKEN`, pointed at the Space. The Deploy frontend workflow builds with `NEXT_PUBLIC_BACKEND_URL` set to the Space, checks the pages, writes the site into `FRONTEND_ORIGIN` on the Space and repeats the browser's CORS preflight. It waits on the `VERCEL_TOKEN` and `HF_TOKEN` secrets. Tick this once a run goes green.
  - [ ] f. Add a check after each deploy that loads the site and calls the backend, then put both live links at the top of the README and of this section. The Live check workflow now does the check after every green deploy and once a day, finding both links from `HF_TOKEN` alone and waking the Space first, so only the links in the README are left once a deploy goes green. The first live version keeps SQLite inside the container, so uploads reset when the Space restarts, and durable storage in Turso stays in item 7.

## Bugs found on the live site

Every session opens the live link first, adds anything broken here, and fixes these before the numbered items.

- None logged yet, because the site is not live.

## Items

- [x] 1. Import the code from PuneethRegonda/studybuddy.ai without the Word reports, plans, contribution notes, generator scripts and tsbuildinfo. Keep the MIT LICENSE and credit the original team in the README.
  - [x] a. Import the application source (frontend and backend) together with the original MIT LICENSE, leaving out reports, plans, contribution notes, generator scripts, build output and tsbuildinfo.
  - [x] b. Write a README that credits the original team (Mahesh Cheekuri, Puneeth Regonda, Siri Chandana Uppula and Sunil Vurandur), explains the layout and lists the local setup steps from the upstream SETUP_AND_RUN.md.
  - [x] c. Check that the backend modules import cleanly in a fresh virtualenv, add npm scripts for typecheck, and handle the missing demo video. The upstream public/brainRot.mp4 (39 MB) was left out of the import, so the video tab in app/ui/main-display/content/video-content.tsx should load it from a configurable URL or hide itself when none is set.
- [x] 2. Replace the paid Anthropic calls (six files) with one provider module. Groq free tier is the default and Gemini free tier is the fallback, with model names in one config.
  - [x] a. Add backend/llm.py, one provider module that sends chat and PDF prompts to Groq first and falls back to Gemini, with the model names and timeouts in one config read from environment variables. Talk to both through their plain HTTP APIs so no extra SDK is needed, and cover it with pytest tests that mock the network.
  - [x] b. Move main.py and study_agent.py onto the new module, including the chat history, system prompts and token usage that study_agent.py reports.
  - [x] c. Move document_processor.py, knowledge_graph.py and eval_harness.py onto the module, then drop the anthropic package from requirements.txt and ANTHROPIC_API_KEY from the env example and check_imports.py.
  - [x] d. Add a small live smoke script that sends one prompt to each configured provider, and document the provider settings in the README.
- [x] 3. Swap sentence-transformers and ChromaDB, which pull in PyTorch, for fastembed and a lightweight store so the backend fits in free hosting.
  - [x] a. Put embeddings behind a small module that uses fastembed with the same all-MiniLM-L6-v2 model (ONNX, no PyTorch), with the model name read from an environment variable and pytest tests that use a fake embedder.
  - [x] b. Replace ChromaDB in rag_pipeline.py with a lightweight store that keeps chunk vectors in the existing SQLite database and ranks them by cosine similarity with numpy, keeping the embed_and_store, retrieve_chunks and delete_collection signatures that main.py, study_agent.py and eval_harness.py call.
  - [x] c. Drop chromadb and sentence-transformers from requirements.txt, remove the allow-missing advice from check_imports.py and the README, and add a script that reindexes documents uploaded before the switch.
- [x] 4. Split the 1,100-line main.py into Flask blueprints, add robust JSON parsing, upload type checks and size limits, and lock CORS to the frontend origin.
  - [x] a. Start a routes package. Move the shared model helpers and the content cache into routes/common.py, and move the upload and the flashcard, quiz, mind map and mini game routes into a generation blueprint that main.py registers, with route tests for the moved endpoints.
  - [x] b. Move the document, section and study session routes into their own blueprints.
  - [x] c. Move the agent, text to speech, static audio, eval and RAG routes into blueprints, so main.py only builds the app and registers them.
  - [x] d. Make JSON handling robust. Return a clear 400 when a request body is missing or not JSON, and let extract_json recover the JSON from model replies that wrap it in prose or leave a trailing comma. The parser lives in json_reply.py and the document processor and knowledge graph now use it too.
  - [x] e. Done in step c of the Live link section. Check uploads by type and size. Accept only PDF, plain text and Markdown files whose content matches the extension, cap the request size with MAX_CONTENT_LENGTH from an environment variable, and answer oversized uploads with a JSON 413.
  - [x] f. Done in step c of the Live link section. Lock CORS to the frontend origin read from FRONTEND_ORIGIN (comma separated for several), defaulting to http://localhost:3000, and document it in the env example and README.
- [x] 5. Move focus detection fully into the browser with the MediaPipe package already in package.json, and delete focus_server.py, which returns random values. The browser engine in app/lib/focus-detection already did the work, so focus_server.py is gone, the WASM runtime is pinned to the installed 0.10.35 package instead of @latest, the GPU delegate falls back to the CPU, and CI checks that the versions stay in step.
- [x] 6. Done in step b of the Live link section. Upgrade Next.js 15.3.1 to a patched release because of later security advisories.
- [ ] 7. Host for free. Frontend on Vercel, backend on Hugging Face Spaces or Render, and persistent data in Turso or Supabase free tiers because free containers lose local SQLite files.
  - [x] a. Read the database location from `DATABASE_URL` with the local SQLite file as the default, and let SQLite connections cross gunicorn's threads and wait for a writer instead of failing with "database is locked".
  - [ ] b. Once Rohit has a free Turso database, add its SQLAlchemy driver, pass the URL and auth token to the Space as secrets, and run the route tests against it.
  - [ ] c. Copy any documents already on the Space into the durable database once, then drop the warning about uploads resetting from the README.
- [x] 8. Tests, CI and a README with setup steps.
  - [x] a. Add frontend unit tests with Vitest for the focus scoring, the focus prediction and the adaptive state machine, run them in CI and document them in the README. The tests found three bugs that are now fixed. The blink rate counted every blink since the page opened against a one minute window, so it climbed all session and dragged everyone's focus score down. The countdown to low focus subtracted the elapsed time twice, so it almost never fired. Skipping a suggested break left the 25 minute timer running, so the break came back every half minute.
  - [x] b. Add an ESLint flat config (`next lint` has no config yet and is deprecated in Next.js 15.5), fix what it reports and run it in CI. `npm run lint` now runs ESLint directly with the Next.js rules and CI fails on any error. It caught the quiz calling useState after an early return, which would have crashed React when a quiz loaded after an invalid one, and that is fixed. Untyped `any` values only warn for now, see step d.
  - [x] c. Follow the README setup steps on a fresh clone and fix anything that is missing or out of date. The steps worked as written on Node 22 with Python 3.9 and 3.13, including the import check, both test suites, lint, the dev server pages and the API calls. The run did show that an upload without a model key ended in a bare 500 and that the dashboard swallowed every upload error, so the spinner stopped and nothing explained why. Routes that need a model now answer 503 with `"reason": "model_unavailable"` when none can reply, and the dashboard shows the backend's reason in the agent card, including type and size refusals and an unreachable server while the Space wakes up.
  - [x] d. Give the dashboard, agent service, mind map and focus engine payloads real types in place of `any`, then make `@typescript-eslint/no-explicit-any` an error in `eslint.config.mjs`. The backend replies are typed in `app/lib/api-types.ts`, the content services return tagged content that the main display narrows by tab, the focus engine uses the MediaPipe types through a type-only import, and the rule is now an error. Typing the upload reply showed that a fresh upload never passed its knowledge graph or section concepts to the sidebar, so the concept mastery view stayed empty until a reload, and that is fixed.

## Needs Rohit

- Create free Groq and Gemini API keys and add them as GROQ_API_KEY and GEMINI_API_KEY in backend/.env. Every backend module now goes through backend/llm.py, which tries Groq first and falls back to Gemini, so no feature that generates content will work until at least one key is set. Afterwards run `python3 smoke_llm.py` inside backend/ to confirm that both keys and the default model names work.
- Done. `GROQ_API_KEY` and `GEMINI_API_KEY` are saved as repository secrets.
- Add `HF_TOKEN` (a Hugging Face token with write access) and `VERCEL_TOKEN` as repository secrets in this repository. The same tokens already saved in safe-stride work here too. The Deploy backend runs from 2026-11-24 through 2026-11-29 stopped with "these repository secrets are missing: HF_TOKEN", the Deploy frontend runs stop with "These repository secrets are missing: VERCEL_TOKEN HF_TOKEN", and both deploy workflows are ready to go as soon as the secrets exist. Afterwards rerun Deploy backend first and then Deploy frontend from the Actions tab, or just push.
- Check the Gemini free tier limits for `gemini-3.5-flash-lite` in Google AI Studio under Rate limits, because Google only shows them there. The code assumes conservative limits until you confirm.
- A free Turso account for durable storage in item 7, which can wait until the site is live.
- Optional. Host the original demo clip somewhere public and set NEXT_PUBLIC_DEMO_VIDEO_URL if you want the video component to show it.
