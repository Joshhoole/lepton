# Lepton 0.6.3

Lepton is a private, local node canvas for AI image, video and text generation. It runs on your own computer, opens in
your browser, and talks to the providers with your own API keys. No account, no hosting, no telemetry.

## New in 0.6.3

The cost of every run before you press the button, a spending history, and images you can call by name.

- **What a run costs.** Every node that spends money shows a figure at its top right: what the next run is expected
  to cost with the model and settings chosen. It follows the size, the length, sound, the number of results and what
  is connected. Rest the pointer on it for the working and the rate. Prices are each provider's own published ones,
  read fresh once a day, for Kie.ai, Higgsfield, fal.ai, Anthropic, Google and OpenAI.
- **Spending history.** Settings → Spending adds up what has been spent: today, the last seven days, this month and
  all time, split by service and by model, with the recent runs listed.
- **Mention an image by its name.** A prompt can say `@exterior castle gate` as well as `@image 1`. A Media node goes
  by its file's name until you rename it; rename from the reference strip or the node, and every mention follows.
- **Picture nodes are the picture.** Media and Preview nodes no longer sit in a panel: the picture fills the node,
  with its name as a small label above. Press and move to drag, press and let go to enlarge.
- **About this picture.** The enlarged view has a panel with the name, size, shape and file type, and for a generated
  picture the model, the date and the prompt with a Copy button. `I` shows and hides it.
- **Kie.ai models offer exactly what Kie takes.** Choices, limits, defaults and required inputs are read from each
  model's own description, so Kling 4.0 runs to 30 seconds at 720p or 1080p, Kling runs are accepted again, and a
  missing start image is said on the node before anything is sent.
- **Prompt length on Kie.ai models.** The node counts against each model's own limit as you write and says by how
  much a prompt is over.
- **Saving keeps running nodes running.** A node that is generating while a project is saved carries on and delivers
  its result.
- Renaming a node to the name it already had no longer adds an undo step, and a page that is newer than the running
  server says that Lepton needs restarting.
- **One way to start.** Lepton starts with `npm start` in its folder. The `Start Lepton` files are no longer part of
  the download.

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
- ⇧A quick add, single-key shortcuts for every node type, and a shortcuts list in Settings.

### Providers, with your keys
- Higgsfield (Seedance, Kling, Wan, Soul, Grok Imagine, LTX, MiniMax, PixVerse and the rest of the catalogue),
  Google Gemini (Nano Banana image models, Veo video, Gemini text), OpenAI (GPT Image, Sora, GPT text), Anthropic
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
- Select nodes and download everything they hold as one .zip.
- Projects save to plain folders (`project.json` + `media/`) that you can back up, move or share; media is copied in
  so a project stays complete after provider links expire, and unsaved changes are never dropped silently.

## Version history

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
