# ADR-0031: The office floor draws on demand, from baked pictures

- Status: Accepted for Windows; re-measure on macOS
- Date: 2026-12-24
- Refs: `implementation_plan.md` P3.1, P3.3, P3.4, P3.9, P3.10; ADR-0007, ADR-0021, ADR-0027, ADR-0028; `budget-ledger.md`; code: `apps/desktop-client/src/office-canvas/`

## Context

The floor has to hold 60 frames a second while eight agents stream and walk, leave the main thread to the code view (no task over 16 ms, TC-UI-01), cost nothing while nobody does anything, and run under the policy of ADR-0027. PixiJS 8.23 as it comes misses this in several ways:

- Its system-wide ticker never stops: 61 animation frames a second in an idle office.
- `ticker.maxFPS = 60` gives 58 frames a second on a 60 Hz screen, because it drops every frame that comes a moment early.
- `cacheAsTexture` keeps its multisample buffers (39 MB for the base room, whose picture needs 7) and draws the room in one task of 28–37 ms.
- It writes code at run time (`new Function`), which the policy refuses.
- `preference: 'webgl'` as a plain string falls back to other renderers without a word, WebGPU among them.

## Decision

1. **One loop, on demand.** The application's own ticker is the only source of frames; `Ticker.system` is stopped. Whatever moves asks for the next frame. Whatever moves again later sets the one timer there is. A frame whose picture would be the same is not drawn.
2. **60 frames a second, on faster screens too.** A gate of our own takes the place of `maxFPS`: it keeps every frame of a 60 Hz screen, and about 60 of a faster one.
3. **The office's clock decides what is seen.** Positions, pulses and beacons follow from the time alone, never from the number of frames. Skipping frames, sleeping and waking therefore change nothing. Pulses and rack lights count from the moment the floor is opened: by the computer's clock alone, the same office would look different every day, because a day is no multiple of the 1.4 s that the lights take. They go on for as long as somebody works, in steps too small to see (a quarter of a pixel, 5 % of the light): each of them takes a third of the frames, both together a little more than half.
4. **Decoration gives way.** Whoever leaves the browser a frame's worth of work claims the next frame (`src/lib/frames.ts`), as the code view does for new lines. If only signals would change in it, the floor leaves that frame out and takes the one after, whoever has claimed that. News, people on their way and a moving camera never wait.
5. **Everything is a baked picture.** The room is one page, desks and people are another. Both are built from the shapes of Office-Iso in steps of at most about 6 ms, and a finished page replaces the old one in a single frame. The first step waits for the frame after the change: for another theme the browser has the whole page to style and paint again. A page is built again only for another room, theme or screen density, or after a lost graphics context. Glows are worked out once; there are no filters. A new page is shown once the graphics are through with it and have reported no error; if they have, it is baked again, three times at most (point 8).
6. **No generated code, no workers.** `pixi.js/unsafe-eval` (which is what makes PixiJS work *without* `unsafe-eval`) is loaded first. The floor loads no image files, so the `blob:` workers that ADR-0027 left open are not needed: the policy stays as it is.
7. **Names, chips and buttons are HTML**, in one container that follows the camera with a single style write a frame. They work before PixiJS has loaded, and without WebGL. The name of somebody who walks has a layer to itself, moved by a `transform` and nothing else: browsers do that without working out styles or painting. With 12 people walking this takes half the time that moving the buttons themselves took. What has to be seen over a name is HTML as well. A name would hide the beacon of the canvas, which DS-Floor-Kit draws last of all: so the name of whoever is stuck has a lamp that is as bright as the beacon in every frame, and in the plan the whole sign is a button that leads to the alert.
8. **When drawing fails.** A lost context is given back and everything is baked again. If there is none after 5 s, or no WebGL2 at all, the stage says so and offers to try again. A start gets three tries within a second before that: when its graphics process has crashed, Chrome has no WebGL2 to offer for about half a second, and then it has. Single steps can fail as well, and only `getError` tells: without a graphics card, Chrome 159 loses about one in 60,000 of the copies that turn a smoothed drawing into a texture, because something else in its graphics process changes what is read just then. A test page with nothing but those three commands shows it, too. A baked page would keep such a hole until the next bake, so it is asked for (point 5). The question goes out with a fence and is answered a frame later with a graphics card, so the page does not wait. After ten frames it does, for a few milliseconds when nothing else goes on: without a graphics card, Chrome draws the page first and does not get to the canvas for as long as anything on the page moves (the spinner in "Try again", which turns until the floor is there), unless somebody waits for it. On the canvas itself the next frame makes up for a lost one.
9. **It counts itself**, in development and diagnostic builds only (`VITE_OFFICE_DIAGNOSTICS=1`): frame times, dropped frames, walks and collisions, by the places people are drawn at. `pnpm --filter desktop-client test:tc-ui-02` reads these counters.

## Consequences

- An idle office asks for no frame at all, and one in which people only work rests between two pulses.
- The plan of the office (P3.11) asks for less still. Its people, and the signs over desks that need you, are HTML like their names, nothing else in it pulses, and walking is a matter of the browser's compositor: the canvas draws when somebody sets out, hands something over, comes back or changes, and not in between. The room goes on underneath without being drawn, so one frame is enough to come back to it.
- The first frame with the floor on it compiles the one graphics program there is. That takes longer than 16 ms, once per launch, before anybody streams.
- The browser makes programs of its own for what is HTML, one for each new kind of shape, 5 to 25 ms each, and no picture comes meanwhile. An empty seat and the card of whoever walks through the plan need three of them. So both are drawn once when the plan opens, for a moment and too faint to be seen (`.floor-rehearsal`), and not in the frames in which people get up.
- New things on the floor are shapes in `scene/`, baked like the rest. A filter, a second program or an image file would undo part of this decision.
- Pages are sized for the largest zoom within a limit. With two or three wings on a sharp screen the room turns slightly soft near the largest zoom; people, desks and names stay sharp.
- `preference: 'webgpu'` remains an option of `createFloor` (ADR-0028). The floor's page in development builds (`/__ds/floor`) has a choice for it, and no other screen uses it. The picture is the same. With WebGPU, PixiJS 8.23 warns in the console whenever a baked page is given back, because its batches remember the pages they drew.
