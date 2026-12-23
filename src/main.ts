import "./styles.css";
import {
  BUOY_COLORS,
  BuoyDef,
  DX,
  GRAVITY,
  GRID_SIZE,
  PRESET_LIST,
  PresetId,
  ToolId
} from "./sim/constants";
import { ShallowWaterSim } from "./sim/ShallowWaterSim";
import { TankScene } from "./render/TankScene";
import { TideGaugePanel } from "./ui/TideGaugePanel";

const TOOL_HINTS: Record<ToolId, string> = {
  orbit: "Drag to orbit · Pinch or scroll to zoom · Pick a tool below to sculpt or launch waves",
  raise: "Drag on the tank to raise erodible island terrain & sand spits",
  lower: "Drag on the tank to dig harbors, channels, or deeper basins",
  seawall: "Drag to build non-erodible Concrete Seawall barriers that deflect surges",
  fault: "Drag a line across the seafloor to rupture a tectonic fault (uplifts one side, drops the other)",
  landslide: "Drag down an underwater slope to trigger a submarine landslide tsunami",
  meteor: "Tap anywhere on the ocean to drop a meteor splash crater & radial wave",
  buoy: "Tap anywhere on the water to drop a virtual tide-gauge buoy (up to 6)"
};

const viewportEl = document.getElementById("viewport")!;
const presetBarEl = document.getElementById("preset-bar")!;
const statsEl = document.getElementById("sim-stats")!;
const toolHintEl = document.getElementById("tool-hint")!;
const toolDockEl = document.getElementById("tool-dock")!;
const brushSizeEl = document.getElementById("brush-size") as HTMLInputElement;
const btnDemoFault = document.getElementById("btn-demo-fault")!;
const btnHeatmap = document.getElementById("btn-heatmap")!;
const btnPause = document.getElementById("btn-pause")!;
const btnReset = document.getElementById("btn-reset")!;
const heatmapLegendEl = document.getElementById("heatmap-legend")!;
const gaugePanelEl = document.getElementById("gauge-panel")!;
const btnToggleGauge = document.getElementById("btn-toggle-gauge")!;
const gaugeCanvas = document.getElementById("gauge-canvas") as HTMLCanvasElement;
const buoyListEl = document.getElementById("buoy-list")!;

const tankScene = new TankScene(viewportEl);
const sim = new ShallowWaterSim(tankScene.renderer);
tankScene.bindSim(sim);

const tidePanel = new TideGaugePanel(gaugeCanvas, buoyListEl);

let currentPreset: PresetId = "volcanic-atoll";
let activeTool: ToolId = "orbit";
let paused = false;
let manualRender = false;
let heatmapOn = false;
let nextBuoyId = 1;
let buoys: BuoyDef[] = [];

// Collapse tide gauge by default on small portrait phones so the 3D tank stays spacious
if (window.innerWidth <= 640) {
  gaugePanelEl.classList.add("collapsed");
  btnToggleGauge.textContent = "Show";
}

function getBrushRadiusUv(): number {
  return Number(brushSizeEl.value) / 1000;
}

function loadPreset(id: PresetId): void {
  currentPreset = id;
  sim.loadPreset(id);
  const meta = PRESET_LIST.find((p) => p.id === id)!;
  buoys = meta.defaultBuoys.map((b) => ({ ...b, id: nextBuoyId++ }));
  const samples = sim.sampleBuoys(buoys);
  tankScene.syncBuoys(buoys, samples);
  tidePanel.reset(buoys);
  updatePresetButtons();
}

function updatePresetButtons(): void {
  const buttons = presetBarEl.querySelectorAll<HTMLButtonElement>("button[data-preset]");
  buttons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.preset === currentPreset);
  });
}

function setTool(tool: ToolId): void {
  activeTool = tool;
  tankScene.controls.enabled = tool === "orbit";
  tankScene.updateBrushPreview(null, 0);
  tankScene.updateLinePreview(null, null);
  toolHintEl.textContent = TOOL_HINTS[tool];
  const buttons = toolDockEl.querySelectorAll<HTMLButtonElement>("button[data-tool]");
  buttons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tool === tool);
  });
}

function setHeatmap(on: boolean): void {
  heatmapOn = on;
  tankScene.setHeatmapVisible(on);
  btnHeatmap.classList.toggle("active", on);
  heatmapLegendEl.classList.toggle("visible", on);
}

// Build preset buttons
for (const p of PRESET_LIST) {
  const btn = document.createElement("button");
  btn.className = "pill-btn";
  btn.dataset.preset = p.id;
  btn.textContent = p.name;
  btn.title = p.subtitle;
  btn.addEventListener("click", () => loadPreset(p.id));
  presetBarEl.appendChild(btn);
}

// Tool buttons
toolDockEl.querySelectorAll<HTMLButtonElement>("button[data-tool]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setTool(btn.dataset.tool as ToolId);
  });
});

btnDemoFault.addEventListener("click", () => {
  const meta = PRESET_LIST.find((p) => p.id === currentPreset)!;
  const f = meta.demoFault;
  sim.triggerFaultRupture(f.u0, f.v0, f.u1, f.v1, f.slip);
});

btnHeatmap.addEventListener("click", () => setHeatmap(!heatmapOn));

btnPause.addEventListener("click", () => {
  paused = !paused;
  btnPause.textContent = paused ? "▶ Play" : "⏸ Pause";
  btnPause.classList.toggle("active", paused);
});

btnReset.addEventListener("click", () => loadPreset(currentPreset));

btnToggleGauge.addEventListener("click", () => {
  const collapsed = gaugePanelEl.classList.toggle("collapsed");
  btnToggleGauge.textContent = collapsed ? "Show" : "Hide";
  if (!collapsed) tidePanel.draw();
});

// Pointer interaction for sculpting, fault drawing, landslide, meteor, buoy drop
const dom = tankScene.renderer.domElement;
let isPointerDown = false;
let dragStartUv: { u: number; v: number } | null = null;
let dragCurrUv: { u: number; v: number } | null = null;

function applyContinuousBrush(uv: { u: number; v: number }): void {
  const r = getBrushRadiusUv();
  if (activeTool === "raise") sim.sculptTerrain("raise", uv.u, uv.v, r, 1.35);
  else if (activeTool === "lower") sim.sculptTerrain("lower", uv.u, uv.v, r, 1.35);
  else if (activeTool === "seawall") sim.sculptTerrain("seawall", uv.u, uv.v, r * 0.72, 2.2);
}

dom.addEventListener("pointerdown", (e) => {
  if (activeTool === "orbit" || e.button === 2) return;
  const uv = tankScene.screenToUv(e.clientX, e.clientY);
  if (!uv) return;
  isPointerDown = true;
  dragStartUv = uv;
  dragCurrUv = uv;
  dom.setPointerCapture(e.pointerId);

  if (activeTool === "raise" || activeTool === "lower" || activeTool === "seawall") {
    applyContinuousBrush(uv);
  } else if (activeTool === "meteor") {
    sim.triggerMeteorSplash(uv.u, uv.v, 8.8);
    isPointerDown = false;
  } else if (activeTool === "buoy") {
    const color = BUOY_COLORS[buoys.length % BUOY_COLORS.length];
    if (buoys.length >= 6) buoys.shift();
    buoys.push({
      id: nextBuoyId++,
      label: `Buoy #${nextBuoyId - 1}`,
      u: uv.u,
      v: uv.v,
      color
    });
    const samples = sim.sampleBuoys(buoys);
    tankScene.syncBuoys(buoys, samples);
    tidePanel.pushSamples(buoys, samples);
    isPointerDown = false;
  } else if (activeTool === "fault" || activeTool === "landslide") {
    tankScene.updateLinePreview(uv, uv, activeTool === "fault" ? "#fb923c" : "#38bdf8");
  }
});

dom.addEventListener("pointermove", (e) => {
  if (activeTool === "orbit") return;
  const uv = tankScene.screenToUv(e.clientX, e.clientY);
  if (activeTool === "raise" || activeTool === "lower" || activeTool === "seawall" || activeTool === "meteor") {
    const color = activeTool === "seawall" ? "#cbd5e1" : activeTool === "meteor" ? "#fb923c" : "#38bdf8";
    tankScene.updateBrushPreview(uv, getBrushRadiusUv(), color);
  }
  if (!isPointerDown || !uv) return;
  dragCurrUv = uv;
  if (activeTool === "raise" || activeTool === "lower" || activeTool === "seawall") {
    applyContinuousBrush(uv);
  } else if (activeTool === "fault" || activeTool === "landslide") {
    tankScene.updateLinePreview(dragStartUv, uv, activeTool === "fault" ? "#fb923c" : "#38bdf8");
  }
});

function finishDrag(): void {
  if (!isPointerDown) return;
  if (dragStartUv && dragCurrUv) {
    const dist = Math.hypot(dragCurrUv.u - dragStartUv.u, dragCurrUv.v - dragStartUv.v);
    if (activeTool === "fault" && dist > 0.025) {
      sim.triggerFaultRupture(dragStartUv.u, dragStartUv.v, dragCurrUv.u, dragCurrUv.v, 5.5);
    } else if (activeTool === "landslide") {
      const endUv = dist > 0.02 ? dragCurrUv : { u: dragStartUv.u + 0.07, v: dragStartUv.v };
      sim.triggerLandslide(dragStartUv.u, dragStartUv.v, endUv.u, endUv.v, 4.8);
    }
  }
  isPointerDown = false;
  dragStartUv = null;
  dragCurrUv = null;
  tankScene.updateLinePreview(null, null);
}

dom.addEventListener("pointerup", finishDrag);
dom.addEventListener("pointercancel", finishDrag);

window.addEventListener("resize", () => {
  tankScene.resize(viewportEl.clientWidth, viewportEl.clientHeight);
  tidePanel.draw();
});

// Initial map load
loadPreset("volcanic-atoll");

// Animation loop
let frameCount = 0;
let fpsAccum = 0;
let fpsDisplay = 60;
let lastNow = performance.now();
const startNow = lastNow;
let sampleAccum = 0;

function animate(now: number): void {
  requestAnimationFrame(animate);
  if (manualRender) return;
  const dtReal = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;

  fpsAccum += dtReal;
  frameCount++;
  if (fpsAccum >= 0.5) {
    fpsDisplay = Math.round(frameCount / fpsAccum);
    fpsAccum = 0;
    frameCount = 0;
    statsEl.textContent = `t = ${sim.simTime.toFixed(1)}s · ${fpsDisplay} fps`;
  }

  if (!paused) {
    // Run physical time slightly accelerated (3.2x real-time) so 5 km coastal tsunamis feel crisp and dramatic
    sim.step(dtReal * 3.2, 6);
    sampleAccum += dtReal;
    if (sampleAccum >= 0.09) {
      sampleAccum = 0;
      const samples = sim.sampleBuoys(buoys);
      tankScene.syncBuoys(buoys, samples);
      tidePanel.pushSamples(buoys, samples);
    }
  }

  tankScene.render((now - startNow) / 1000);
}

requestAnimationFrame(animate);

// Expose headless verification & demo control API
declare global {
  interface Window {
    __TSUNAMI_TANK__: {
      getConstants: () => { gridSize: number; dx: number; gravity: number; useFloat32: boolean };
      loadPreset: (id: PresetId) => void;
      loadFlatBasin: (depthMeters: number) => void;
      triggerPlanarTestWave: (centerU: number, sigmaU: number, amplitudeMeters: number) => void;
      triggerFault: (u0: number, v0: number, u1: number, v1: number, slip?: number) => void;
      triggerLandslide: (u0: number, v0: number, u1: number, v1: number, strength?: number) => void;
      triggerMeteor: (u: number, v: number, strength?: number) => void;
      sculpt: (mode: "raise" | "lower" | "seawall", u: number, v: number, radius?: number, strength?: number) => void;
      step: (seconds: number, maxSubsteps?: number) => number;
      sampleBuoys: (uvs?: Array<{ u: number; v: number }>) => ReturnType<ShallowWaterSim["sampleBuoys"]>;
      readDiagnostics: () => ReturnType<ShallowWaterSim["readDiagnostics"]>;
      setHeatmap: (on: boolean) => void;
      setPaused: (p: boolean) => void;
      setCamera: (pos: [number, number, number], target: [number, number, number]) => void;
      setGaugeVisible: (visible: boolean) => void;
      getSimTime: () => number;
      getBuoyHistory: () => ReturnType<TideGaugePanel["getHistory"]>;
      syncBuoysAndGauge: () => void;
      setManualRender: (on: boolean) => void;
      renderOnce: (elapsedSec?: number) => void;
    };
  }
}

window.__TSUNAMI_TANK__ = {
  getConstants: () => ({
    gridSize: GRID_SIZE,
    dx: DX,
    gravity: GRAVITY,
    useFloat32: sim.useFloat32
  }),
  loadPreset,
  loadFlatBasin: (depthMeters: number) => {
    sim.loadFlatBasin(depthMeters);
  },
  triggerPlanarTestWave: (centerU: number, sigmaU: number, amplitudeMeters: number) => {
    sim.triggerPlanarTestWave(centerU, sigmaU, amplitudeMeters);
  },
  triggerFault: (u0, v0, u1, v1, slip = 5.5) => {
    sim.triggerFaultRupture(u0, v0, u1, v1, slip);
  },
  triggerLandslide: (u0, v0, u1, v1, strength = 4.8) => {
    sim.triggerLandslide(u0, v0, u1, v1, strength);
  },
  triggerMeteor: (u, v, strength = 8.8) => {
    sim.triggerMeteorSplash(u, v, strength);
  },
  sculpt: (mode, u, v, radius = 0.045, strength = 1.6) => {
    sim.sculptTerrain(mode, u, v, radius, strength);
  },
  step: (seconds, maxSubsteps = 8) => sim.step(seconds, maxSubsteps),
  sampleBuoys: (uvs) => sim.sampleBuoys(uvs ?? buoys),
  readDiagnostics: () => sim.readDiagnostics(),
  setHeatmap,
  setPaused: (p: boolean) => {
    paused = p;
    btnPause.textContent = paused ? "▶ Play" : "⏸ Pause";
    btnPause.classList.toggle("active", paused);
  },
  setCamera: (pos, target) => tankScene.setCameraPose(pos, target),
  setGaugeVisible: (visible: boolean) => {
    gaugePanelEl.classList.toggle("collapsed", !visible);
    btnToggleGauge.textContent = visible ? "Hide" : "Show";
    if (visible) tidePanel.draw();
  },
  getSimTime: () => sim.simTime,
  getBuoyHistory: () => tidePanel.getHistory(),
  syncBuoysAndGauge: () => {
    const samples = sim.sampleBuoys(buoys);
    tankScene.syncBuoys(buoys, samples);
    tidePanel.pushSamples(buoys, samples);
    statsEl.textContent = `t = ${sim.simTime.toFixed(1)}s · 60 fps`;
  },
  setManualRender: (on: boolean) => {
    manualRender = on;
  },
  renderOnce: (elapsedSec?: number) => {
    tankScene.render(elapsedSec ?? sim.simTime * 0.25);
  }
};
