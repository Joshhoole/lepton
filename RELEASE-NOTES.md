# Lepton 0.7.0

Lepton is a private, local node canvas for AI image, video and text generation. It runs on your own computer, opens in
your browser, and talks to the providers with your own API keys. No account, no hosting, no telemetry.

## New in 0.7.0

A progress bar while things are made, Meta's Muse models, the Slate for marking takes, and Settings in one window.

- **Progress on the Generate button.** While a picture, video or sound is being made, the button fills with a
  percentage, paced from how long that model has taken for you before. It reaches about 90% around the usual time and
  fills to 100% when the result arrives. The node shows the time so far, and long runs say what is usual.
- **Meta Muse Image 2 and Muse Video 2** with a fal.ai key: pictures and edits with up to 10 references, and 4 to 30
  second video with sound from text, a start frame, references or an existing clip. Voice and music clips can be
  connected as references, and `@image 1` / `@audio 1` in a prompt are passed on the way Muse expects.
- **The Slate.** Mark any result, or any video you uploaded, as **Good**, **Maybe** or **So-so**. The Slate (`M`)
  files every take by scene with V1, V2, V3 numbers; click a take to go to it, drag takes and scenes into order,
  and download one scene or all of them as a zip with a folder per scene, ready for an editor.
- **Grab a frame from a video.** In the viewer, pause and press **Grab frame** (`G`): the frame lands on the board
  at full size, ready to generate from. `,` and `.` step a frame; `F` fills the screen.
- **Settings is a window**, with Connections, Spending, Storage, General and Shortcuts each in its own section. No part
  of a saved key is ever shown.
- **Bigger downloads.** A zip can pass 4 GB, and Lepton keeps answering while it is made.

## New in 0.6.5

Generations now survive a disconnect, and Kie.ai errors say what to do.

- **Runs carry on by themselves.** Close Lepton, restart it or lose the connection while something is generating, and
  the result still arrives: Lepton follows every open run and picks it up again when it starts.
- **The node tells you what it is waiting for**, then finishes without a click. Runs that had failed with a network
  error are looked for again when you open their project.
- **Clear Kie.ai messages.** A file Kie.ai turns away is named, with Kie's own reason. A key Kie.ai or fal.ai does not
  recognise says where to copy it again.

## New in 0.6.4

HappyWan joins the video models, and every model's settings now match what its provider takes.

- **HappyWan on Kie.ai.** Two new video models, HappyWan and HappyWan Prime. One model does text to video, a start
  frame, an end frame or both, references (up to 50 pictures, 10 clips and 10 sounds), editing a clip and extending
  one: 480P, 720P or 1080P, 2 to 45 seconds, with or without sound. **Connected video** says what a connected clip
  is for: a reference, an edit or an extension. The cost on the node follows the size, the length and the clip.
- **Happy Wan on Higgsfield** takes a start frame, an end frame, reference images, clips and audio, with the
  provider's own resolutions, shapes and lengths.
- **Wan 3.0 to 30 seconds.** Wan 3.0 and Wan 3.0 Prime on Kie.ai run from 2 to 30 seconds.
- **Every model offers what its provider takes.** The models from Higgsfield, Kie.ai, Google and OpenAI were compared
  with their providers' documentation, and sizes, shapes, qualities, lengths and inputs brought into line. Seedance
  2.0 and 2.5 on Kie.ai gain 4k, Grok Imagine gains 1080p and lengths up to 30 seconds, Nano Banana 2 and 2.1 gain
  the panoramic shapes, and GPT Image 2.5 and 2.6 gain the Extra high and Max qualities.
- **A setting a model does not take is never sent.** Change a node's model and a choice the new model lacks is
  swapped for the model's own spelling or dropped. The same check runs again as the node runs.
- **A prompt on its own is enough.** Higgsfield models with several ways in (Seedance, Kling, Wan, Happy Wan, LTX,
  PixVerse and others) run from a prompt alone. An input is asked for only when the model always needs it.
- **Models under the right kind.** Kling 4.0 Image and Wan 2.7 Image are with the picture models, Gemini Omni Flash
  with the video models. Wan 2.7 Image has an **Images** setting for how many pictures one request makes.
- **Costs for more models.** 24 models that showed no cost now show one, and a new Kie.ai model has its cost the day
  it appears.
- **Steadier runs.** A provider that drops out for a moment leaves the models on your nodes as they are, a run whose
  job is gone says so on the node, and opening a project picks up the runs that were still going.
- **Board fixes.** New project starts with its own name, menus show names exactly as typed, importing a file that is
  not a board leaves the board as it is, Enter presses the dialog button that has focus, and Prompt batch keeps
  decimals such as "1.5" and quoted speech when it splits.

The changelog has every change in full.

## Getting it running

Install Node.js (18 or newer), run `npm start` in the folder and open the address it prints. Add a key in Settings
and the model lists fill in. The README has the full guide, including
how to do it with an AI assistant.

## Everything in the app

### The canvas
- Prompt, Image, Video, Audio, LLM, Prompt batch, Combine, Preview, Compare, Media, Link and Skill nodes,
  wired by dragging between ports. Notes and titles for keeping a plan on the same board.
- Drop a connection on empty canvas to create a matching node; drop a node onto a connection to splice it in.
- Select several nodes and drag one strand: every selected node connects at once.
- Groups with labels and muted colours, a tab for each group down the left edge that glides to it, panels you can
  resize, and groups that fold into a small card you can keep wiring to.
- Copy, cut, paste (also between boards and tabs), duplicate with ⌘D or by ⌘/⌥-dragging, nudge with the arrow keys,
  undo anything with ⌘Z. Paste text to get a Prompt node; paste or drop images, video and audio to get Media.
- Resizable Media, Preview, Compare and Note nodes, with a minimum size so nothing spills out.
- Scissors and a pen at the left end of the dock; snapping to other nodes and to a grid; Tidy up.
- Grab a frame from any video in the viewer and put it on the board as a picture.
- ⇧A quick add, single-key shortcuts for every node type, and a shortcuts list in Settings.

### Providers, with your keys
- Higgsfield (Seedance, Kling, Wan, Soul, Grok Imagine, LTX, MiniMax, PixVerse and the rest of the catalogue),
  Google Gemini (Nano Banana image models, Veo video, Gemini text), OpenAI (GPT Image, GPT text), Anthropic
  (Claude text), Kie.ai and fal.ai.
- Model lists come live from each provider, so new models appear as soon as they are published. One entry per model;
  input modes (text, image, reference) are chosen automatically from what you connect.
- Controls are built from each model's own parameter list: aspect ratio, resolution, quality, duration, sound, batch
  size and the model's extras under Advanced.
- What the next run is expected to cost is shown on the node, and Settings → Spending keeps the history.
- Keys are checked before they are saved, stored only on your machine, and never written into boards or projects.

### Generation that doesn't lose work
- Every run is tracked by the local server: refresh or close the page mid-generation and it resumes, with no credits
  spent twice.
- A progress bar on the Generate button, paced from how long each model takes for you.
- Generation history on every Image and Video node: past runs are kept, restorable and deletable, and the active run
  is what feeds the next node.
- Auto aspect ratio: a ratio or shape word in the prompt wins, otherwise a connected image sets the shape.
- Mentions: type `@` in a prompt to refer to a connected image by number (`@image 2`) or by its name, with a
  numbered thumbnail strip on the node; tags follow their image when you rewire, and a run stops early if a mention points at nothing.

### Text and knowledge
- LLM nodes take a system prompt, an instruction and any mix of text, images, video and audio, and feed their output
  onward as a prompt.
- Prompt batch splits one LLM answer into separate prompts, each on its own port, with one-click fan-out to an Image
  or Video node per prompt.
- Skills: install folders of knowledge (`SKILL.md` plus reference files, the layout other AI tools use) from a .zip,
  .md or folder, edit them in the app, and connect them to any LLM node.

### Comparing and delivering
- Compare node: two images or videos under a slider, side by side, overlaid or as a difference, with synced video
  playback.
- The Slate: mark takes Good, Maybe or So-so, see them by scene, put them in order and download them as a zip with
  a folder per scene.
- Select nodes and download everything they hold as one .zip.
- Projects save to plain folders (`project.json` + `media/`) that you can back up, move or share; media is copied in
  so a project stays complete after provider links expire, and unsaved changes are never dropped silently.

## Version history

- 0.7.0 — Progress bar on the Generate button, Meta Muse Image 2 and Muse Video 2, the Slate, grab a frame from a
  video, Settings as a window, bigger downloads.
- 0.6.5 — runs carry on through a disconnect, clearer Kie.ai upload and key messages
- 0.6.4 — HappyWan on Kie.ai, every model's settings matched to its provider, prompt-only runs on Higgsfield
  models with several input modes, costs for more models, steadier runs.
- 0.6.3 — The cost of a run on every node and a spending history, images mentioned by name,
  picture nodes without a panel, an info panel in the enlarged view, Kie.ai models read from their own descriptions.
- 0.6.1 — A much faster board, undo for everything, notes and titles, scissors and pen, Link in / Link out, Combine,
  the Audio node, crop and draw on images, snapping and Tidy up, group tabs, stop a run, the large editor, Storage.
- 0.6.0 — Audio references, one node for a whole prompt batch, peek cards, reorderable references, show in
  folder, prompt length warning, .skill installs.
- 0.5.1 — Kie.ai and fal.ai providers, stretchable text boxes, save prompt, plain key placeholders.
- 0.5.0 — Layout undo, launchers for Mac and Windows, tidier Skills sidebar, Auto aspect ratio follows the prompt
  first, Higgsfield models with undocumented file inputs get their ports, Space no longer re-presses the last button.
- 0.4.0 — Skills, multi-connect from a selection, collapsible groups.
- 0.3.1 — Media saved into a project folder works as an input again.
- 0.3.0 — Compare node, resizable nodes, copy / cut / paste and modifier-drag duplicate, @ mentions, multi-download.
- 0.2.0 — Projects, generation history, groups sidebar, refresh-safe jobs, performance work for large boards.
- 0.1.0 — The canvas, the first four providers, live model lists, groups and auto aspect ratio.
