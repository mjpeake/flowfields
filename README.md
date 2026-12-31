Flow Fields is a TypeScript library for creating mesmerizing flow field visualizations. It provides numerous parameters to create a desired flow field, with each parameter offering ways of creating unique patterns and effects.

## Installation

You can install FlowFields via npm:
```bash
npm i @mjpeake/flowfields
```

Alternatively, you can also use the following script tag reference:
```html
<script src="https://cdn.jsdelivr.net/npm/@mjpeake/flowfields@2.0.7/dist/flowfields.js"></script>
```

## Usage

To use FlowFields in your project, include the library in your HTML file and initialize it with the appropriate parameters. Here's an example of how to create a TraceField visualization:

```html {linenos=inline}
<!DOCTYPE html>
<html>

<head>
  <title>Flow Fields</title>
  <link rel="stylesheet" href="./assets/style.css">
  <script src="https://ajax.googleapis.com/ajax/libs/jquery/3.7.1/jquery.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/@mjpeake/flowfields@2.0.7/dist/flowfields.js"></script>
</head>

<body>
  <div id="flowfield"></div>
  <script>
    $(document).ready(function () {
      const examples = new FlowFields.Examples()
      FlowFields.FlowField("flowfield", examples.Random());
    });
  </script>
</body>
</html>
```

This example initializes a Flow Fields visualization using one of the predefined examples.

### New Configuration Overview

The updated configuration (`Config`) offers a more flexible and dynamic way to control the appearance and behavior of your flow fields. Below are the key parameters available and what they allow you to customize:

#### **Color Options**
- **`color`** (string | string[]): 
  - Sets the color(s) for the flow field. You can specify a single color or an array of colors to create more variety. If no color is set, an error will be thrown.
- **`backgroundColor`** (string):
  - Defines the background color of the visualization. Like `color`, this must be specified; otherwise, an error will occur.

#### **Color Distribution**
- **`colorDistribution`** (string):
  - Determines how the color is distributed across the flow field. It can have one of three values:
    - **`layered`**: Colors will be arranged in distinct layers, ideal for creating multi-layered effects.
    - **`noise`**: Colors are distributed based on noise patterns, resulting in a more randomized, organic feel.
    - **`random`**: Colors are assigned randomly across the flow field, offering a fully randomized approach.

#### **Flow Characteristics**
- **`flowDensity`** (number):
  - Controls the density of the flow. A higher value results in a more crowded flow field, while a lower value gives a sparser effect. Default is `0.5`.
- **`flowIntensity`** (number):
  - Adjusts the strength of the flow. Increasing the intensity makes the flow more pronounced, while lowering it makes the movement subtler. Default is `0.35`.
- **`flowWidth`** (number):
  - Specifies the width of the flow lines. Larger values will make the flow more expansive and broader, while smaller values give a finer, tighter look. Default is `1`.

#### **Progressive drawing**
- **`drawDuration`** (number): approximate drawing duration in milliseconds; defaults to 8000. Use `0` for an immediate composition. Slower devices can take longer instead of blocking the page.
- The renderer honours the user's reduced-motion preference by drawing the finished composition immediately.
- `FlowFields.FlowField(id, config, { paused: true })` can start paused, and returns a controller with `pause()`, `resume()`, `restart()`, `finish()` and `destroy()`. Destroy a renderer when removing it from a page to cancel its animation and resize handlers. Optionally set `initialProgress: 0.06` to draw a small native set of paths before playback starts, useful for a paused showcase.

#### **Continuous trails**
- Set `{ continuous: "streams" }` in the third argument to animate staggered native paths with a moving fading tail. New paths sample a slowly shifting Perlin noise slice; the existing strands complete naturally before replacement.
- `{ continuous: "silk" }` grows and softly dissolves each entire strand; `{ continuous: "ink" }` leaves a persistent fading ink trace behind the moving heads.
- Set `continuousSpeed` and `continuousDensity` as optional multipliers (default 1), bounded to 0.25–2 and 0.5–4 respectively. Density uses CSS viewport dimensions and a hard maximum of 1200 live strands (820 for small screens). Dense stream modes overlap new births with naturally dissolving previous tails within this cap, preventing periodic empty-looking frames. Set `continuousWarmup` (0–1, default 0) to prewarm a fraction of strands into late growth rather than starting at uniformly random lifecycle ages. `continuousTailScale` (0.5–2.5, default 1) independently scales the fading lifetime; multiplying it by the inverse change in head speed preserves the physical tail length when retiming a composition. Streams additionally support `continuousPersistence` (0–20 seconds, default 0) to deposit freshly traversed native segments into a transparent history layer which fades exponentially.
- `{ continuous: "advection" }` advances actual particle positions through the native Perlin field, drawing only translucent travelled segments into fading history. Unlike streams it does not overlay brighter moving tails; depth emerges from repeated overlaps. Its default history is 12 seconds, and its warmup (0–1, advection default 0.45) pre-runs the same particle simulation for up to 2.5 history time constants. Its transparent history uses multiplicative decay to retain palette colors. It caps particles at 600 (360 on narrow screens). Set `continuousEvolution` (0–1, advection default 0.035, other modes 0.45) and `continuousTurns` (0.5–3, advection default 1.65, other modes 2.15) for field evolution and curvature. Smaller layer spacing keeps different palette inks aligned.
- Advection hosts that already provide the exact artwork background with CSS may opt into `continuousDirectCanvas: true`. The same translucent history is drawn directly into the visible canvas, eliminating its separate backing surface and per-frame full-canvas compositing. The canvas bitmap is transparent in this mode; use the default buffered rendering if exporting an opaque image. Its optional controller `setPalette(colors, backgroundColor, flowIntensity)` returns `true` when existing history can be transferred in place, retaining particle geometry, alpha and playback state. Use six-digit hex colours and update the host CSS background. Shared inks require no pixel rewrite; monochrome can tint exactly, while unrelated palettes transfer composited history into mixtures of the new authored inks until exact native strokes replace it. The default buffered and progressive APIs are unchanged.
- Continuous modes are opt-in; the default progressive composition and immediate `drawDuration: 0` behavior remain unchanged. A reduced-motion preference produces a finished still rather than continuous motion.

#### **Noise and Layering Control**
- **`noiseScale`** (number):
  - Modifies the scale of noise patterns that influence the flow. A smaller value results in more detailed noise, while larger values smooth out the noise.
- **`noiseResolution`** (number):
  - Adjusts the resolution of the noise pattern. Smaller values create more granular noise, while larger values create smoother, less detailed noise patterns. Default is `0.075`.
- **`layerCount`** (number):
  - Defines the number of layers to create in the flow field. Layers give depth and structure to the flow, allowing for more complex compositions. Default is `0` (no layers).
- **`layerStep`** (number):
  - Determines the step size between layers. If `layerCount` is greater than 0, this controls the spacing between layers. Default is `1` if layers are enabled, otherwise `0`.

---

This new configuration allows you to fine-tune both the aesthetics and dynamics of the flow field, giving you full control over colors, flow behavior, and noise patterns. The ability to specify how colors are distributed, and whether the flow is layered or influenced by noise, creates endless possibilities for visually complex and engaging animations.

## License

This project is licensed under the MIT License - see the [LICENSE](https://github.com/mjpeake/flowfields/blob/main/LICENSE) file for details.