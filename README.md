# World Map Editor

A worldbuilding map editor that runs in the browser. Start from today's Earth, an old border era, a random world or an empty ocean, then paint countries, build spheres of influence, redraw borders and raise new land.

**Open it: https://mergincanli.github.io/World-Map-Editor/**

![The map editor showing Europe, Africa and Asia in the Atlas style](preview.jpg)

## What it does

- Earth in 3,240 provinces, with borders for 1914, 1939, 1942, 1962, 1989 and today on a timeline. Add your own moments next to them, or remove the ones you do not need.
- Spheres of influence with soft, strong or firm influence and rival claims.
- Tools to paint territory, redraw a border freehand, split a country, raise or sink land, and add markers, arrows and text.
- Flat map, equal area map and globe.
- Nine map styles, among them a hand-drawn ink atlas, glowing neon rivers, and Kaiser, a dark and clean strategy game look.
- Random worlds and blank worlds, with their own mountains and rivers.
- Export as a picture, as a province ID map with a CSV table, as GeoJSON, or as a world file.
- Import a world file, a GeoJSON file made here, or a GeoJSON map from anywhere else. In a blank world, or for shapes that belong to the open world, an import can become a new moment on the timeline.

![Six of the nine styles: Ink atlas, Neon rivers, Copperplate, Kaiser, War room and Atlas](docs/styles.jpg)

## Saving

Worlds are saved in your own browser (IndexedDB) as you work. Nothing is sent anywhere. Clearing the browser's site data also clears your worlds, so export a world file of anything you want to keep. Import the same file on another computer to move a world there.

## Run it on your own computer

There is no build step and nothing to install. Any static web server will do, because browsers do not load modules from a file opened with a double click:

```sh
npx serve .
# or
python3 -m http.server 8000
```

It needs a browser with WebGL 2, which every current version of Chrome, Edge, Firefox and Safari has.

## Keys

| Key | What it does |
| --- | --- |
| V B S R C L M A T | Select, Paint, Sphere, Redraw, Split, Land, Marker, Arrow, Text |
| N | New country |
| Alt click | Pick a country up from the map |
| Right drag, or Space and drag | Move the map with any tool |
| [ and ] | Brush size |
| 1 2 3 | Countries, Spheres, Both |
| G | Flat, equal area, globe |
| Ctrl Z, Ctrl Shift Z | Undo, redo |

## How the code is laid out

| File | Job |
| --- | --- |
| `js/main.js` | Start, draw loop, switching worlds and moments |
| `js/model.js` | The world in memory, edits, undo |
| `js/mesh.js` | Provinces, their triangles and border lines, kept in map-wide cells so an edit touches only a few |
| `js/geo.js` | Cutting and joining shapes, decoding the map data |
| `js/gl.js` | The WebGL 2 renderer |
| `js/view.js` | Camera and the three projections |
| `js/labels.js` | Placing and drawing names |
| `js/themes.js`, `js/tone.js` | The nine styles, and fitting country colours to them |
| `js/ink.js`, `js/decor.js` | Mountains, woods, ships and other pen drawing |
| `js/rivers.js`, `js/gen.js` | Rivers from terrain, random worlds |
| `js/tools.js` | Mouse, touch and keyboard, all tools |
| `js/ui.js`, `js/dom.js` | Panels, dialogs and controls |
| `js/store.js` | Saving |
| `js/export.js`, `js/import.js` | Exporting and importing |
| `js/whatif.js` | The "What if" button, which only shows when the editor runs inside Claude |

Two things must stay the same or saved worlds break: the province ids in `data/world.json`, and the storage names in `js/store.js`.

## Credits

- Map data: [Natural Earth](https://www.naturalearthdata.com/), public domain. Relief and land cover: NASA.
- Borders of today follow the United Nations, plus Kosovo, Taiwan and Palestine. Old frontiers that cut through modern provinces were drawn by hand, so treat them as close, not exact.
- Libraries in `vendor/`: earcut, polygon-clipping and d3-delaunay. Notices are in [vendor/LICENSES.txt](vendor/LICENSES.txt).
- Fonts in `fonts/` are under the SIL Open Font License. Notices are in [fonts/LICENSES.txt](fonts/LICENSES.txt).
