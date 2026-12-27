<p align="center">
  <img src="docs/banner.png" alt="Skidline: a low-poly rally car on a forest stage" width="100%">
</p>

<p align="center">
  <a href="https://george-coroi.github.io/skidline/"><b>Play Skidline</b></a>
  &nbsp;/&nbsp; Free &nbsp;/&nbsp; No install &nbsp;/&nbsp; Runs in the browser
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Driving through a tarmac hairpin with chevron boards and straw bales on the outside" width="90%">
</p>

Skidline is an original rally game made with three.js. Every stage is built from a short code, so the same code always gives the same stage. Send the code to a friend and race the clock. Built with Claude (Anthropic).

## What's in it

| Feature | What you get |
| --- | --- |
| **Daily stage** | A new stage every day, the same for everyone. |
| **Random stages** | Any code makes a stage: a 2.3 km loop with hairpins, jumps and drops. |
| **Three biomes** | Forest, Alpine (snow) and Canyon (desert), each with its own trees, colours and surfaces. |
| **Night stages** | About one stage in four runs at night: moonlight, stars, and the car's lamps lighting the road. They are lighter to draw than day stages (no sun shadows, a shorter view). |
| **Surfaces** | Tarmac, gravel and snow each grip differently. Grass costs a little speed. |
| **Racing line** | A computer driver laps each stage with the game's own physics to find the fastest line. It is not drawn (finding it yourself is the fun); it sets the medal times, and the gravel ruts follow it. |
| **Car types** | Rally (balanced), Buggy (quick off the line, grips best, barely slowed by grass) and Truck (heavy: grips best on gravel, snow and grass and barely slows off the road, but slides on tarmac and pulls slowly). Pick under the colours in the menu. Medal times are always set with the Rally car. |
| **Drift and jump points** | Sliding sideways on the road or flying off a jump scores points. Every long drift or jump adds 1 to the multiplier (up to ×5); the combo banks after a short pause, and a crash or a reset loses it. Points never change your time. Your best per stage is kept, and the challenge link text includes your points. |
| **Weather** | Each stage code picks its weather: clear, rain (slippery roads, spray off the wheels, a wet shine), a snowstorm in Alpine, or thick fog. Rain brings lightning and thunder. Friends on the same code get the same weather, and the medal times allow for it. |
| **Medals** | Gold, silver and bronze are 10%, 22% and 38% slower than that computer lap, so each stage gets targets that match its difficulty. Split times at four checkpoints. |
| **Challenge links** | After a run, copy a link that carries the stage and your time. |
| **Track editor** | Draw your own stage point by point, paint each part tarmac, gravel or snow, then test drive and share it. |
| **Car** | An early-80s box-flared rally coupé in five colours, modelled in Blender. |

<p align="center">
  <img src="docs/menu.png" alt="The menu: today's stage, a stage code box, car colours and the controls" width="49%">
  <img src="docs/editor.png" alt="The track editor with a stage drawn in gravel, snow and tarmac" width="49%">
</p>

## Controls

| Key | Action |
| --- | --- |
| `W A S D` or arrows | Drive |
| `Space` | Handbrake |
| `R` | Back on the road (+5 s) |
| `C` | Change camera |
| `M` | Sound on or off |
| `Q` | Graphics quality |
| `Esc` | Menu |

**Ultra** graphics (Settings > Graphics) has its own film look: a low evening sun with sunbeams, carved and icy snow, ploughed banks, sharp snowy mountains, needle-branched pines, lakes that mirror the scene, snow that builds up on the car, headlight beams and motion blur. It starts in the low chase camera and needs a good graphics card.

Controllers work too. Trees and rocks are solid.

On an iPad or another touchscreen, controls appear on the screen: left and right steering buttons, a brake and a throttle. In the track editor, pinch to zoom and hold a point to delete it. In Safari, Share > Add to Home Screen opens the game without the address bar.

## Run it yourself

There is no build step to play or host it. Any static file server works:

```
npx serve .
```

Then open the address it prints. Opening `index.html` straight from your computer will not work, because browsers block the module scripts on `file://`.

To host your own copy, put this folder in a public GitHub repository, then Settings > Pages > Deploy from branch `main`, folder `/ (root)`.

## Files

| File | What it is |
| --- | --- |
| `index.html` | the page: menus, results screen and track editor layout |
| `styles/game.css` | colours, type and layout of the menus and HUD |
| `js/game.js` | the game: stage generation, physics, rendering, sound and editor |
| `models/car.glb` | the car body, a 3D model made in Blender |
| `models/scenery.glb` | the trees (pine, spruce, broadleaf, acacia), grass, bushes, rocks, forest-floor plants and spectators, made in Blender |
| `tools/build_scenery.py` | the Blender script that builds and exports the scenery models |
| `tools/build_car.py` | the Blender script that builds and exports the car (`blender --background --python tools/build_car.py`) |
| `tools/build_three.mjs` | makes the trimmed three.js; run it again when `game.js` starts using a new part of three.js |
| `tools/slim_glb.mjs` | packs the models (`models/*.bin`); run it again after exporting from Blender |
| `docs/` | the images on this page |

three.js (version 0.160) is kept in `vendor/three`, so there is nothing to install. The page loads a trimmed copy with only the parts the game uses.

## Known limits

- It needs a reasonably modern browser with WebGL 2.
- On slow laptops, press `Q` to switch to low graphics quality.
- Best times are saved in your own browser only.
