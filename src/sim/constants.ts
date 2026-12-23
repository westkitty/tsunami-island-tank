export const GRID_SIZE = 256;
export const DX = 20.0; // meters per grid cell (256 * 20 = 5120 m tank)
export const DOMAIN_METERS = GRID_SIZE * DX;
export const GRAVITY = 9.81; // m/s^2
export const CFL_LIMIT = 0.35; // strict CFL < 0.45 for rock-solid stability
export const MAX_VELOCITY = 45.0; // m/s velocity clamp

// Three.js scene scaling
export const WORLD_SIZE = 60.0; // horizontal width/depth in Three.js units
export const VERTICAL_SCALE = 0.24; // Three.js units per vertical meter

export type ToolId =
  | "orbit"
  | "raise"
  | "lower"
  | "seawall"
  | "fault"
  | "landslide"
  | "meteor"
  | "buoy";

export type PresetId =
  | "volcanic-atoll"
  | "narrow-fjord"
  | "harbor-breakwater"
  | "twin-islands";

export interface BuoyDef {
  id: number;
  label: string;
  u: number; // [0, 1]
  v: number; // [0, 1]
  color: string;
}

export interface FaultDef {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  slip: number; // meters of peak vertical displacement
}

export interface PresetMetadata {
  id: PresetId;
  name: string;
  subtitle: string;
  defaultBuoys: Omit<BuoyDef, "id">[];
  demoFault: FaultDef;
  demoLandslide: { u: number; v: number; du: number; dv: number };
  demoMeteor: { u: number; v: number };
}

export const BUOY_COLORS = [
  "#38bdf8",
  "#fb923c",
  "#a78bfa",
  "#34d399",
  "#f472b6",
  "#facc15"
];

export const PRESET_LIST: PresetMetadata[] = [
  {
    id: "volcanic-atoll",
    name: "Volcanic Atoll",
    subtitle: "Ring reef, harbor channel & central cone",
    defaultBuoys: [
      { label: "Outer Shelf", u: 0.27, v: 0.50, color: BUOY_COLORS[0] },
      { label: "Reef Pass", u: 0.67, v: 0.58, color: BUOY_COLORS[1] },
      { label: "Inner Lagoon", u: 0.54, v: 0.36, color: BUOY_COLORS[2] }
    ],
    demoFault: { u0: 0.14, v0: 0.16, u1: 0.18, v1: 0.84, slip: 5.5 },
    demoLandslide: { u: 0.34, v: 0.34, du: -0.09, dv: -0.07 },
    demoMeteor: { u: 0.22, v: 0.28 }
  },
  {
    id: "narrow-fjord",
    name: "Narrow Fjord",
    subtitle: "Steep funneling walls amplifying surge",
    defaultBuoys: [
      { label: "Fjord Mouth", u: 0.25, v: 0.50, color: BUOY_COLORS[0] },
      { label: "Mid Canyon", u: 0.52, v: 0.50, color: BUOY_COLORS[1] },
      { label: "Harbor Cove", u: 0.77, v: 0.50, color: BUOY_COLORS[2] }
    ],
    demoFault: { u0: 0.12, v0: 0.18, u1: 0.12, v1: 0.82, slip: 5.0 },
    demoLandslide: { u: 0.42, v: 0.32, du: 0.06, dv: 0.12 },
    demoMeteor: { u: 0.24, v: 0.50 }
  },
  {
    id: "harbor-breakwater",
    name: "Harbor Breakwater",
    subtitle: "Erodible sand spit vs concrete seawall",
    defaultBuoys: [
      { label: "Approach", u: 0.28, v: 0.50, color: BUOY_COLORS[0] },
      { label: "Sand Spit", u: 0.56, v: 0.67, color: BUOY_COLORS[1] },
      { label: "Inner Bay", u: 0.72, v: 0.48, color: BUOY_COLORS[2] }
    ],
    demoFault: { u0: 0.15, v0: 0.14, u1: 0.17, v1: 0.86, slip: 5.8 },
    demoLandslide: { u: 0.30, v: 0.65, du: 0.10, dv: -0.05 },
    demoMeteor: { u: 0.26, v: 0.46 }
  },
  {
    id: "twin-islands",
    name: "Twin Islands",
    subtitle: "Channel refraction & wave interference",
    defaultBuoys: [
      { label: "Windward", u: 0.24, v: 0.48, color: BUOY_COLORS[0] },
      { label: "Strait", u: 0.52, v: 0.50, color: BUOY_COLORS[1] },
      { label: "Leeward", u: 0.78, v: 0.52, color: BUOY_COLORS[2] }
    ],
    demoFault: { u0: 0.14, v0: 0.15, u1: 0.16, v1: 0.85, slip: 5.2 },
    demoLandslide: { u: 0.40, v: 0.35, du: 0.08, dv: 0.08 },
    demoMeteor: { u: 0.25, v: 0.32 }
  }
];
