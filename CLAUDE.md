# Claude Context

Ported off Quarto in August 2026 onto the markdown compiler shared with
`calc3`, `ode-book`, and `analysis-book`. Netlify does not build this repo:
`npm run deploy` builds `dist/` locally and uploads it.

    npm run dev      watch + rebuild + livereload
    npm run build    dist/
    npm run pdf      dist/, then shader stills → LaTeX → latex/build/main.pdf
    npm run contact  contact sheets of every captured still, for review
    npm run deploy   build, then netlify deploy --prod (refuses a dirty tree)

## Structure

- `book/book.yml` — the whole site: parts, chapters, slugs, all book-specific choices
- `book/intro.md` — the page "Begin reading" opens to
- `book/cirm/`, `book/ihp/`, `book/3d/` — one directory per course, sources plus assets
- `book/shaders/hero/` — the cover shader
- `compiler/` — markdown → `dist/` (parse → resolve → highlight → emit);
  `emit-latex.js` is the print side of the same tree
- `latex/preamble/preamble.tex` — the print design, hand-authored;
  `latex/build/` is generated (gitignored)
- `site/` — page shells (`layout.js`), dev loop (`dev.js`), assets
- `tools/capture.mjs` — photographs each shader for print (see below)
- `tools/contact-sheet.mjs` — lays the stills out for checking by eye
- `tools/from-quarto.mjs` — the one-time port script, kept for reference
- `EXTRA/` — unpublished pages: code listings, solutions, unfinished chapters

The compiler knows nothing about this book's content: every course name,
label, URL and grouping lives in `book.yml`.

## What `book.yml` can say

| key | meaning |
|---|---|
| `{file, slug}` | explicit URL per chapter — required, since five CIRM days share basenames |
| `numbering: per-part` | each course numbers its chapters from 1 |
| `subtitle:` on a part | a line under the course name on the cover |
| `- group: X` | a named run of chapters inside a part |
| `label:` on a chapter | short nav name; the page keeps its own heading |
| `sub: true` | hangs under the entry above it (a day's homework) |
| `shader:` | the cover's picture, from `book/shaders/` |
| `print: {blurb}` | the PDF's cover line, where the web blurb's promise of live examples cannot hold |

A chapter whose `#` heading carries `{.unnumbered}` is front matter: it keeps
its place and takes no number. A part holding one such chapter renders as a
bare link with no heading and nothing to fold.

## Conventions

- Shaders: `<chapter-dir>/shaders/<name>/image.glsl`, embedded with
  `::shader{src="name" layout="tabbed"}` — a leaf directive, unnumbered and
  uncaptioned. Only the directories a page actually embeds are copied.
- Callouts: `:::note` / `:::tip` / `:::warning` / `:::important`; a leading
  `##` inside one becomes its title.
- Math: `$$ … $$` display, `$ … $` inline. The parser accepts every spelling
  TeX does, including `$$x = 1$$` on one line — remark alone silently drops
  or inlines those. Book-wide macros go in `book/macros.tex`.
- Slugs mirror the Quarto-era paths so every published URL still resolves;
  the build writes `dist/_redirects` for the old `.html` forms. Renaming a
  source directory never changes a URL — `file:` and `slug:` are independent.

## The print edition

`npm run pdf` is opt-in and slow (a browser window opens for a few minutes
on a cold cache; LaTeX takes another minute). The web build and the dev
loop never touch it. It was added in September 2026 for a tenure-case PDF:
do-it-now quality, redo-it-later structure.

- Every `::shader` embed becomes a still, captured by `tools/capture.mjs`
  in a real (headed, GPU) Chromium through a virtual clock: single-pass
  shaders are photographed at `iTime = 2.5`, multi-pass ones as three
  stills after 60, 240 and 480 frames. A `print.json` beside a shader's
  `image.glsl` overrides that — `time`, `frames`, `mouse`, `drag`, `size`;
  the file's header documents each. It never ships with the site.
- Stills cache in `.cache/stills/` keyed on the shader directory's
  contents; a failed capture prints a marked placeholder and is listed at
  the end of the build rather than stopping it.
- Print numbering is LaTeX's own and matches the site by construction
  (chapters restart per part, unnumbered chapters take no number). There
  is no aux check, because the book has no labels yet; lift calc3's if
  that changes.
- Under each still, faintly: the shader's name and a link to the live
  page (`url:` in `book.yml`). Standalone pages close the book as
  unnumbered back matter.
- Code is coloured from the same Shiki tokens as the site (`\HL` runs in
  a fancyvrb `Highlighting` environment); callouts are tcolorboxes in the
  site's colours; GFM tables are `xltabular` with a wrapping last column.

The sibling books' `:::figure` / `:::demo` captured-figure system is still
absent: a shader is this book's only kind of figure, and the still harness
above is its whole print form.

## The shader sandbox

`site/assets/shader-sandbox.js` is the prebuilt `@stevejtrettel/shader-sandbox`
bundle, vendored and never edited — source lives in its own repo. It is
re-themed entirely from `book.css` via the custom properties it exposes; those
rules need `shader-sandbox[data-theme]` selectors, because the component styles
itself through that attribute and outranks a bare element selector.
`site/assets/shader.js` constructs the element (so `src` is absolute before
upgrade) and holds it to the page's theme, which it otherwise ignores.

## Fonts

Headings IBM Plex Sans · body EB Garamond · code JetBrains Mono
