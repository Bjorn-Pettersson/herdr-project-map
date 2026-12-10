---
name: review-artifacts
description: Produce the review artifact for a review gate in review/<issue>/ (screenshots, asset sheets, plots, NOTES.md). Use when an issue labelled review-gate is built, or when a repo needs its review command written.
---

# Review artifacts

A review gate ends in something a person can judge in under a minute by looking: a screenshot, an asset sheet, a plot, a short output sample. The Herdr Project map panel shows `review/<issue>/` next to Approve and Request changes buttons.

Run this in a subagent when your tool offers one, so the screenshots stay out of the main context. Pass it the issue number and the issue's "Review artifact" line, and get back the file list.

## Steps

1. **Find the repo's review command.** Look for `review` in `package.json` scripts, the Makefile or `scripts/`. If it exists, run it with the issue number and go to step 3.
2. **Write the review command once**, using the recipe below that fits. It takes the issue number, writes into `review/<N>/`, and exits non-zero on failure. Add it to the repo's CLAUDE.md command list. Later gates only run it.
3. **Check the images.** Open each one. Redo any that is blank, black, cropped wrong or shows an error page.
4. **Write `review/<N>/NOTES.md`**, under 15 lines:
   - What was built, in one sentence.
   - What to look at: 2 to 4 bullets, each naming an image.
   - The question to decide, phrased so "approve" or a short change answers it.
   - How to try it yourself: one command.
5. **Done when** `review/<N>/` holds 1 to 4 images under 500 KB each, at most 1600 px wide, plus NOTES.md, and every image passed step 3. Commit the folder with the gate's PR.

## Recipes

- **Web page or browser game.** Headless Chromium through Playwright or `puppeteer-core`. Load the built app, drive it to the state under review, take a screenshot. Use a fixed viewport (1280x800) so rounds compare.
- **Images and sprites.** A contact sheet with ImageMagick: `montage <files> -tile 6x -geometry 160x160+8+8 -background '#333' review/<N>/sheet.png`.
- **Data, an API or a model.** Fetch a small real sample and plot it, or draw an SVG by hand. Put row counts and one sample record in NOTES.md.
- **Animation or movement.** 3 or 4 stills at fixed time steps, not a video.
- **CLI or library.** No image needed. Paste the exact command and its output in NOTES.md, trimmed to what the question needs.
