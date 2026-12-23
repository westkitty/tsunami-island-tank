# The Tsunami & Island Tank — Headless Wave-Speed & Physics Verification Report

**Status:** PASS
**Date:** 2026-12-23T12:30:26.734Z
**Solver:** WebGL2 Ping-Pong GPU Saint-Venant (Audusse Hydrostatic Reconstruction + Rusanov Flux)
**Grid:** 256 × 256 (20 m/cell, domain 5120 m × 5120 m)
**Gravity:** g = 9.81 m/s² | **Texture Format:** RGBA32F (EXT_color_buffer_float)
**Probe Separation:** Δx = 1792.0 m (u = 0.35 → u = 0.7, v = 0.50)

## 1. Shallow-Water Wave Speed Verification: `c = sqrt(g * h)`

| Test Depth `h` (m) | Theoretical `c = sqrt(g·h)` (m/s) | Measured `c` (m/s) | Travel Time `Δt` (s) | Relative Error | NaN Cells | Result |
|---:|---:|---:|---:|---:|---:|:---:|
| 10.0 | 9.905 | 9.925 | 180.56 (75.72s → 256.28s) | 0.20% | 0 | PASS |
| 40.0 | 19.809 | 19.855 | 90.25 (37.85s → 128.11s) | 0.23% | 0 | PASS |

## 2. Numerical Stability, Erosion & Concrete Seawall Stress Test

Tested on **Harbor Breakwater** preset with live terrain sculpting (Raise/Lower/Seawall) + Fault-Line Rupture + Submarine Landslide + Meteor Splash stepped for 120.0 s:

- **NaN / Inf Cells:** 0 (PASS)
- **Max Buoy Wave Height Recorded:** 8.74 m (PASS)
- **Max Flood Depth (Inundation Heatmap):** 3.33 m across 61 flooded dry-land cells (PASS)
- **Erodible Sand Spit Scour Depth:** 6.807 m (PASS)
- **Concrete Seawall Erosion (across 583 seawall cells):** 0.000000 m (PASS)
- **Console Errors:** 0 | **Uncaught Page Errors:** 0
