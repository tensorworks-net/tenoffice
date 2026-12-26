# Rules for agents that build tenoffice

Give this to every agent as its brief, with the directories that are its own.

tenoffice is a new TypeScript library (no runtime dependencies, ever) that reads, renders, edits and writes Word documents, spreadsheets
and presentations in the browser, to be used from a Svelte app later. It is at `/home/evan/tensorworks/tenoffice`. The person it is for
wants it **simple, elegant, idiomatic TypeScript and very testable**, going by the specifications with checklists, supporting all major
formats with LibreOffice as the reference, and collaborative through a CRDT. No user interface yet, but everything one needs.

Read first, in this order: `docs/architecture.md`, `docs/development.md`, then the contracts: `src/core/{color,equal,units}.ts`,
`src/core/document/{document,op}.ts`, `src/core/text/{properties,text,delta,layout}.ts`, `src/core/paint/scene.ts`,
`src/core/fonts/fonts.ts`, `src/core/drawing/{model,theme}.ts`, `src/core/package/{xml,opc,zip}.ts`, and the `model.ts` of the
application you work on.

## Working together

- About ten agents work in this same tree at the same time, each in its own directories, which your task names. Do not edit files outside
  them, with two exceptions: (a) the contract files above may be **extended** (a new optional property, a new member of a union, a clearer
  comment) when your work needs it, in their style; re-read the file right before you edit it, someone else may just have changed it.
  Never rename or remove what is there. (b) A small bug fix in someone else's file, if it blocks you, with a test.
  Anything bigger: write it in your final report.
- Someone else's half-finished work may not type-check. Use the path filters: `./dev check src/word`, `./dev test src/word`.
  A clean check says "no type errors in …"; no output at all, or "NOT CHECKED", means that nothing was checked.
- Edit files locally, run everything with `./dev` (it syncs to server1 and runs there; about a second). **The local disk is nearly full
  (some hundred MB): never install, build, download or generate anything locally.** To look at a picture, `./dev pull tenoffice/tmp/x.png
  <your scratch directory>/`, keep it small, delete it afterwards.
- On server1 your scratch space is `~/tenoffice/tmp/<your area>/` (never `/tmp`, it is RAM). Limit what may run away
  (`timeout 600`, `systemd-run --user --scope -p MemoryMax=4G`). 8 cores are shared by everyone. Its Wi-Fi can drop: `./dev` retries.
  Do not touch other directories in the home directory there.
- **Long jobs wait for a place.** Whatever takes more than about 20 seconds (corpus runs, LibreOffice conversions, long fuzzing) goes
  through the queue: `./dev node test/x.corpus.ts` does so by itself, for anything else `./dev long <command>`, and from a shell on the
  server `~/tenoffice/repo/tools/queue.sh <command>`. Four run at once, with low priority and 4 GB each; the others wait and say so.
  The queue is first come, first served (`./dev queue` lists it), and a job is ended after 20 minutes; `TENOFFICE_MINUTES=40 ./dev long …`
  if it really has to take longer. Use whichever server is free: both have the whole lab.
  Never start one with plain `ssh server1 … &` or `nohup`, and never split one job into several places. Work on a sample while you
  are developing (a few hundred files, with a fixed seed); the whole corpus is for the end. Stop jobs that you no longer need.
- server2 (`TENOFFICE_HOST=server2 ./dev …`) has the same lab on a faster disk. Everything there must go through
  `./dev` or `tools/queue.sh`, because other people's work runs on it, with precedence.
- Do not run git commands that change anything (no commit, stash, checkout, reset). Commits are made centrally.
- The lab is being filled by another agent while you start: toolchain, fonts (`~/tenoffice/fonts`), specifications (`~/tenoffice/specs`, see
  `INDEX.md`), real documents (`~/tenoffice/corpus`, `index.json`), LibreOffice's renderings of them (`~/tenoffice/reference`). Look at what
  is there when you need it; until then rely on what you know and look things up on the web.
- Corpus files are untrusted data: only ever parse them.
- Never copy code from other office suites or libraries. Knowing how they behave is fine.
- Never put the user's name, email or project in requests to outside services.

- **References are LibreOffice's opinion, not the truth.** Look at both pictures before you change anything to match one. Until 16:15 on
  2026-12-25 those of documents with charts or embedded objects were wrong (blank, or a piece of a puzzle: a setting of ours); they have been
  taken away and are made again when needed. Where Office is known to differ, follow Office and note it.

## What good work looks like here

- The simplest design that does all of it. Tables of data over chains of conditions. Small files by subject. Read your code again before
  you finish and take out what is not needed. Someone who opens a file should enjoy it.
- Real files decide. As soon as something works, run it over the corpus (a `test/<area>.corpus.ts` script that prints a summary and
  the worst cases), fix what fails, add a small test next to the code for each bug found. No crash, no endless loop, no quadratic time on
  large files.
- Tests beside the code, quick, one behavior each, input built in the test.
- `docs/checklist/<area>.md`: from the specification, complete, honest.
- Do the whole task. Do not stop at a first version, do not leave TODOs for others within your area, and do not report something
  as done that you have not seen working. When you believe you are finished, go looking for bugs in your own work, for they are there.
- Final report, at most 300 words: what works and how you know, what is missing, what you changed in contracts, what others should know.

- Files outside the repository: the scratch directory is shared by everybody. Put yours into a folder of your own there (named after your part), never `a.png` or `test.ts` at its top: somebody's pictures have been overwritten that way.
- Temporary files in the repository: only as `test/scratch-…`, `tools/scratch…`, `tmp-…` or `…-scratch.ts`, never under `src`.
- LibreOffice is `soffice` in every script (never a path): a wrapper on both servers that gives it the lab's fonts and no network. So it cannot be reached through a socket (`--accept`) either.
- server1 has a faulty spot in its memory (found and taken out of use on 2026-12-25 at 21:15 server time). A crash or failure there before that time that does not repeat is no bug of ours. Repeat on server2 what matters.
- When ./dev says that a server is closed, use the other one; do not go around it with ssh.
- server2 is open again for ./dev check, ./dev test and ./dev light, which go there by themselves and take turns (five at once). It is much faster than server1. It has the documents of the corpus up to 500 KB (44,649 of 47,579) and the reference pictures: `./dev small <command>` queues a long job where fewer are waiting, on server1 or server2 (it says which; pull results from there). Take that for every sample; `./dev long` and `./dev node x.corpus.ts` (always server1) only for the largest files and for complete runs. Write less than 200 MB on server2 and remove it afterwards.
- server1 has too little memory for many runs at once. Whatever names vitest takes turns there (four at once, three workers each); test/*.corpus.ts and anything with --sample go through the long queue. Run only the tests of the files you changed, start no second run of the same tests while one waits, and do not start vitest or large comparisons in other ways.
- A queued job goes on if the connection is lost, and ./dev finds it again by itself; its output is on the server in ~/tenoffice/logs/jobs/<number> for three days. A job queued before 01:52 UTC on 2026-12-26 could be lost silently: if one ended without its results, queue it again. A waiting job that nobody follows for half an hour is given up.

- End only processes that you started yourself, by their number (never `pkill`/`killall` with a pattern): this computer is the user's, and other agents and services run on it. The same on the servers.
