# Curve

A precise SVG editor in your browser. Every shape stays the SVG element you drew, the saved SVG stays clean and readable, and your files never leave your computer.

**[Open Curve →](https://curve.by.dai.studio/)**

Curve is a static web app (installable as a PWA that opens `.svg` files) and an embeddable editor component. [DAI Studio](https://dai.studio) uses it as its SVG editor, and Curve was itself specified and built with DAI Studio. The design lives in [`design.dai`](design.dai).

## Features

- **Native shape editing**: `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path`, `text`, `image` and `use` are each edited through their own on-canvas points. Paths keep their original commands (relative/absolute, shorthand) when edited.
- **Drawing tools**: rectangle, ellipse/circle, line, polygon, star, pen, pencil, text.
- **Inspector**: fill, stroke, opacity, fonts, position, size, rotation, and an attribute editor with number, colour and keyword fields.
- **Layers and arrange**: reorder, group/ungroup, align, distribute, flip, lock, hide.
- **Symbols and definitions**: edit `<symbol>`s through their `<use>` instances; inspect gradients, filters, markers and other `<defs>`.
- **Safe import and clipboard**: copy/paste SVG between documents and apps; scripts and event handlers are stripped on import.
- **Files and export**: open/save local files, autosave in the browser, PNG export, minified SVG.
- **AI agents (WebMCP)**: in browsers with [WebMCP](https://webmachinelearning.github.io/webmcp/), in-browser agents can read the document, create every SVG element type and edit it through Curve's own tools. Each agent edit is one undo step; Settings › *Allow AI agents* turns it off.

## Development

Requires Node.js 22.12 or later and npm.

```sh
git clone https://github.com/dai-studio/ex-curve.git
cd ex-curve
npm install
npm run dev        # Vite dev server
npm test           # Vitest (jsdom)
npm run check      # tsc + svelte-check
npm run build      # check, then build the web app into dist/
```

`npm run preview:cf` builds and serves `dist/` locally with Wrangler, the same way it is served in production.

### Project layout

```
src/
  main.ts       Standalone web app: mounts the editor with the web host
  embed.ts      Public embed API (mountCurve and its types)
  app/          Svelte 5 UI: panels, dialogs, menus, app state
  engine/       Framework-free editor core: document model, shape adapters,
                path parsing, tools, history, snapping, sanitizing, export
  host/         Web host: File System Access, IndexedDB autosave, drag and drop
  agent/        WebMCP bridge, tool definitions, SVG element catalog, input validation
test/           Vitest suites and an embed smoke test page
public/         Static assets, PWA manifest, fonts, icons
scripts/        icons.mjs: extracts the Tabler icons Curve uses into src/app/icons.ts
```

## Embedding

`npm run build:embed` produces a self-contained library in `dist-embed/`:

| File | Contents |
| --- | --- |
| `curve-editor.js` | ES module exporting `mountCurve()` and the public types (Svelte is bundled in) |
| `curve-editor.css` | Styles, scoped to `.curve-app` |
| `curve-editor.d.ts` | Type declarations |
| `third-party-licenses.txt` | Notices for the bundled Svelte and Tabler Icons; keep them with the library |

The editor works only on SVG strings; the host owns all file I/O. Fonts come from the host page.

```ts
import { mountCurve } from './curve-editor.js';
import './curve-editor.css';

const handle = mountCurve({
  target: document.getElementById('editor')!,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"/>',
  displayName: 'drawing.svg',
  callbacks: {
    onSave: async ({ svg, revision }) => {
      await writeSomewhere(svg);
      handle.setSaveState('saved', undefined, revision);
    },
    onDirtyChange: (dirty) => console.log('dirty', dirty),
  },
});
```

Omitting `onSave`, `onSaveAs` or `onOpen` hides the matching command. Pass `webmcp: true` to let in-browser AI agents use the editor (see [WebMCP](#webmcp)). The handle also offers `load`, `newDocument`, `getSvg`, `getSnapshot`, `undo`, `redo`, `zoomToFit` and `destroy`. See [`src/embed.ts`](src/embed.ts) for the full contract.

To smoke-test the build, run `npm run build:embed`, serve the project root, and open `/test/embed.html`.

## WebMCP

Curve registers 21 tools with `document.modelContext` (prefixed `curve_`) when the browser supports WebMCP:

| Group | Tools |
| --- | --- |
| Read | `get_document`, `list_elements`, `get_element`, `get_svg`, `get_selection` |
| Create | `create_element` (every SVG element type, with nested children), `draw_shape`, `add_text`, `create_paint`, `create_effect`, `insert_svg`, `create_symbol` |
| Edit | `set_attributes`, `set_style`, `transform`, `edit_points`, `arrange`, `select` |
| Commands | `list_commands`, `run_command`, `new_document` |

- Tools address elements by Curve's session refs (`e12`) or `#id`; refs are never written into the SVG.
- Every call is validated in the page (the browser doesn't validate against `inputSchema`), goes through the same editor, history and sanitiser as the user, and is one undo step labelled *Agent: …*. A call that fails is rolled back.
- Tools that return document text are marked `untrustedContentHint`; `new_document` is `consequentialHint`. No tool touches files, the clipboard or the network.
- The element catalog is [`src/agent/svgCatalog.ts`](src/agent/svgCatalog.ts); `script` is the only element that can't be created.

To try it, enable WebMCP in Chrome (`chrome://flags`, search for WebMCP). For production, register for the Chrome WebMCP origin trial and build with the token: `VITE_WEBMCP_ORIGIN_TRIAL=<token> npm run build`.

Embeds have WebMCP **off** by default; a host opts in with `mountCurve({ …, webmcp: true })` or `webmcp: { prefix, exposedTo }`.

## Deployment

The app is a static site served by Cloudflare Workers static assets (no Worker script). [`wrangler.jsonc`](wrangler.jsonc) serves [curve.by.dai.studio](https://curve.by.dai.studio/): build with `npm ci && npm run build`, deploy with `npx wrangler deploy`. To deploy your own copy, change `name` and `routes` first.

## Credits

- Icons: [Tabler Icons](https://github.com/tabler/tabler-icons) (MIT)
- Font: [Noto Sans](https://fonts.google.com/noto/specimen/Noto+Sans) ([SIL Open Font License](public/fonts/OFL.txt))
- UI framework: [Svelte](https://github.com/sveltejs/svelte) (MIT)

License texts for everything Curve ships are in [`public/third-party-licenses.txt`](public/third-party-licenses.txt).

## License

[BSD 2-Clause](LICENSE) © 2026 DAI Studio
