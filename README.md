# Ondřej Pavlis — Portfolio

Personal portfolio of **Ondřej Pavlis** (`@opavlis10`): student at SSPŠ Prague, developer, cybersecurity enthusiast and hybrid athlete.

→ Live: [ondrej.pavlis.net](https://ondrej.pavlis.net)
→ The previous version lives on in [OPavlis10/old-portfolio](https://github.com/OPavlis10/old-portfolio).

## What it is

A scroll-run up a painted mountain valley. Scrolling moves a camera along the trail; the stops on the way are the sections of the site.

- **Opening** — while the valley loads, the trail's elevation profile draws itself; then the curtain lifts above a sea of cloud, the camera dives to the trailhead and the name settles out of scrambled glyphs, then dissolves into grains of light as the run starts.
- **The valley** — a real-time three.js scene painted like gouache. Terrain and light are baked in Blender; in the browser every frame goes through an anisotropic Kuwahara filter (brush strokes that follow the shapes), ink contours from depth, gouache colour and a canvas weave. Rock faces get painted slabs and strata, grass gets painted turf, 16,000 painted spruces and pines sway in the wind.
- **Seasons and light** — every day the trail is in the next season (summer, autumn, winter, spring), with snow, golden larches, falling leaves or petals; the light follows the visitor's own clock, from dawn to a moonlit night. The season can be switched at the bottom of the page.
- **About**, two photo chapters (**Training**, **Work**), **Stay Up** taken apart into its layers, **Things I built** as a horizontal gallery over the blurred valley, **What I carry** as an elevation profile of the climb so far and the certificates ahead.
- **Books** — real 3D books; click one and it opens at the middle to a line from it.
- **Freedom** and **Fuel** — photos I took: a drifting collage and prints dropped on a table. Click a photo to enlarge it.
- **Summit** — standing on the top, looking back down the valley; then the contact.

Vanilla HTML, CSS and JavaScript, no build step. Libraries from jsDelivr: [three.js](https://threejs.org) and [Lenis](https://lenis.darkroom.engineering).
`prefers-reduced-motion` is respected.

## Run locally

It loads modules and binary assets, so serve it over HTTP:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Add `?season=winter` (or `summer`, `autumn`, `spring`) and `?tod=19` (an hour of the day) to preview a season and a time of day, `?paint=0` to see the scene without the painting pass.

## Structure

```
index.html   page, sections, copy
styles.css   layout and typography
app.js       opening, scroll, sections, photos, projects, seasons, menu
trail.js     the valley: three.js scene, camera path, trees, seasons, painting pass
books.js     3D books that open
assets/      valley (glb, textures, camera path, trees), photos, gallery, books, projects, meta
```

The Blender sources that make the valley live outside this repo (terrain, bake, painting, scatter scripts).

## License

Code: MIT. Photos, covers and screenshots are not covered by the license.
