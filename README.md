# The Tsunami & Island Tank

A real-time WebGL2 shallow-water wave and coastal-erosion sandbox where you sculpt 3D islands and harbors, paint non-erodible concrete seawalls, rupture seafloor faults, trigger submarine landslides or meteor splashes, and watch physically solved tsunami waves refract, surge, and reshape the shoreline.

**Live Demo:** https://westkitty.github.io/tsunami-island-tank/

## Features
- **GPU WebGL2 Nonlinear Shallow-Water Solver (Saint-Venant):** `256 × 256` ping-pong `RGBA32F` float-texture solver implementing Audusse (2004) hydrostatic reconstruction + Rusanov flux-conservative finite-volume integration with CFL clamping, wet/dry shoreline handling, and NaN/Inf guards.
- **Sediment Erosion & Non-Erodible Concrete Seawalls:** High-speed shallow surges visibly scour loose sand spits and deposit sediment downstream, while concrete seawalls deflect wave energy with zero erosion.
- **Max Flood Depth Inundation Heatmap:** Tracks peak inundation depth on initially dry land cells in GPU memory with an interactive color-ramp overlay and meter legend.
- **Tactile Sculpting & Trigger Tools (Touch & Mouse):**
  - Raise / Lower Island brush
  - Concrete Seawall brush
  - Fault-Line Rupture drawer (dipole uplift/subsidence)
  - Submarine Landslide trigger
  - Meteor Splash drop
  - Virtual Tide-Gauge Buoys with live scrolling wave-height graphs (in meters)
- **4 Dramatic Preset Maps:** Volcanic Atoll, Narrow Fjord, Harbor Breakwater, and Twin Islands.

## Physics Verification (`c = sqrt(g * h)`)
Headless Playwright WebGL2 verification against the production build confirmed shallow-water wave propagation speed matches `c = sqrt(g * h)` within **0.23%** across two test depths (`h = 10 m` and `h = 40 m`), with zero NaNs and zero console errors. See [docs/WAVE_SPEED_VERIFICATION.md](docs/WAVE_SPEED_VERIFICATION.md).

## Local Development
```bash
npm install
npm run dev
npm run build
npm run verify:physics
```
