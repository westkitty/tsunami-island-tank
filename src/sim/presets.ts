import { GRID_SIZE, PresetId } from "./constants";

export interface GeneratedMap {
  terrain: Float32Array; // RGBA: b, concrete, b0, maxFlood
  water: Float32Array;   // RGBA: h, qx, qy, sediment
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(x: number, y: number, octaves = 4): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    v += amp * (valueNoise(x * freq, y * freq) * 2 - 1);
    freq *= 2.04;
    amp *= 0.5;
  }
  return v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / Math.max(1e-6, bax * bax + bay * bay)));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.hypot(dx, dy);
}

export function generatePresetMap(preset: PresetId): GeneratedMap {
  const n = GRID_SIZE;
  const terrain = new Float32Array(n * n * 4);
  const water = new Float32Array(n * n * 4);

  for (let j = 0; j < n; j++) {
    const v = (j + 0.5) / n;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const idx = (j * n + i) * 4;
      let b = -35.0;
      let concrete = 0.0;

      if (preset === "volcanic-atoll") {
        // Center of atoll slightly east so west side has room for dramatic fault rupture
        const cx = 0.56;
        const cy = 0.50;
        const dx = u - cx;
        const dy = v - cy;
        const r = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        const noise = fbm(u * 7.5 + 1.3, v * 7.5 + 2.1, 4);

        // Deep abyssal floor rising to volcanic pedestal
        b = -42.0 + 26.0 * Math.exp(-(r * r) / (0.28 * 0.28));

        // Ring reef & low coastal islands at r ~ 0.195
        const ringDist = Math.abs(r - (0.195 + 0.015 * Math.sin(angle * 3.0 + 0.6)));
        const ringHeight = 25.5 * Math.exp(-(ringDist * ringDist) / (0.044 * 0.044));

        // Carve two navigable passes into the lagoon (east-southeast harbor pass & north pass)
        const sePass = Math.exp(-Math.pow(angle - 0.35, 2) / 0.14);
        const nwPass = Math.exp(-Math.pow(angle + 2.35, 2) / 0.07);
        const passCarve = Math.max(sePass, nwPass * 0.72);

        b += ringHeight * (1.0 - 0.88 * passCarve);

        // Inner lagoon floor (~ -7 m)
        const lagoonMask = 1.0 - smoothstep(0.11, 0.18, r);
        b = b * (1.0 - lagoonMask * 0.45) + (-7.5) * (lagoonMask * 0.45);

        // Central volcanic cone with crater
        const cone = 46.0 * Math.exp(-(r * r) / (0.068 * 0.068));
        const crater = 9.0 * Math.exp(-(r * r) / (0.020 * 0.020));
        b += cone - crater;

        // Low coastal harbor spit on leeward side (east) for vivid flooding
        const spitDist = distToSegment(u, v, 0.70, 0.30, 0.74, 0.46);
        b += 8.5 * Math.exp(-(spitDist * spitDist) / (0.024 * 0.024));

        // Organic terrain roughness
        b += noise * (r < 0.26 ? 2.4 : 1.1);
      } else if (preset === "narrow-fjord") {
        // West open ocean (-40m) funneling into steep fjord channel toward east town cove
        const noise = fbm(u * 8.0 + 4.1, v * 8.0 - 1.7, 4);
        const centerLine = 0.50 + 0.055 * Math.sin(u * 6.0 - 1.2);
        const halfWidth = 0.28 * (1.0 - smoothstep(0.18, 0.82, u)) + 0.055;
        const distFromChannel = Math.abs(v - centerLine);

        // Channel floor shoals from -40m at mouth to -4m at head
        const channelDepth = -40.0 + 36.0 * smoothstep(0.12, 0.84, u);
        // Steep glacial walls
        const wallMask = smoothstep(halfWidth * 0.72, halfWidth * 1.38, distFromChannel);
        const eastHead = smoothstep(0.80, 0.93, u);

        // Low coastal settlement delta at the head of the fjord (u ~ 0.80..0.90)
        const deltaMask = smoothstep(0.75, 0.85, u) * (1.0 - wallMask);
        b = channelDepth * (1.0 - wallMask) + (34.0 + noise * 9.0) * wallMask;
        b = b * (1.0 - deltaMask * 0.85) + (2.0 + noise * 0.9) * (deltaMask * 0.85);
        b += eastHead * 24.0;
        b += noise * 1.4;
      } else if (preset === "harbor-breakwater") {
        // West deep ocean (-36m) -> continental shelf -> sheltered coastal harbor on east
        const noise = fbm(u * 7.0 - 2.3, v * 7.0 + 3.5, 4);

        // Base continental slope from west (-36m) to east (+18m)
        const coastLine = 0.72 + 0.08 * Math.cos((v - 0.5) * Math.PI * 2.2);
        b = -36.0 + 50.0 * smoothstep(0.24, coastLine + 0.14, u);

        // Carve a round sheltered harbor bay around (0.72, 0.50)
        const bayR = Math.hypot((u - 0.72) * 1.15, v - 0.50);
        const bayCarve = 22.0 * Math.exp(-(bayR * bayR) / (0.14 * 0.14));
        b -= bayCarve;

        // Low coastal town terrace around the inner bay (great for flood heatmap!)
        const townBand = smoothstep(0.11, 0.16, bayR) * (1.0 - smoothstep(0.18, 0.25, bayR)) * smoothstep(0.66, 0.74, u);
        b = b * (1.0 - townBand * 0.7) + (2.2 + noise * 0.6) * (townBand * 0.7);

        // South entrance: NARROW ERODIBLE SAND SPIT (concrete = 0)
        const spitDist = distToSegment(u, v, 0.58, 0.78, 0.55, 0.56);
        const spitLift = 16.5 * Math.exp(-(spitDist * spitDist) / (0.022 * 0.022));
        b += spitLift;

        // North entrance: CONCRETE BREAKWATER SEAWALL (non-erodible!)
        const wallDist = distToSegment(u, v, 0.62, 0.23, 0.55, 0.43);
        if (wallDist < 0.022) {
          const wMask = 1.0 - smoothstep(0.011, 0.022, wallDist);
          b = Math.max(b, -4.0 + 11.5 * wMask);
          if (wMask > 0.35) {
            concrete = 1.0;
          }
        }

        // Small offshore rocky islet to refract waves
        const isletR = Math.hypot(u - 0.38, v - 0.36);
        b += 26.0 * Math.exp(-(isletR * isletR) / (0.048 * 0.048));

        b += noise * (concrete > 0.5 ? 0.15 : 1.5);
      } else {
        // twin-islands: two dramatic volcanic islands with a curved channel between them
        const noise = fbm(u * 7.2 + 0.5, v * 7.2 - 3.1, 4);
        b = -38.0;

        // North island
        const r1 = Math.hypot((u - 0.52) * 1.05, (v - 0.32) * 1.15);
        const shelf1 = 28.0 * Math.exp(-(r1 * r1) / (0.16 * 0.16));
        const peak1 = 42.0 * Math.exp(-(r1 * r1) / (0.072 * 0.072));

        // South island
        const r2 = Math.hypot((u - 0.58) * 1.1, (v - 0.69) * 1.05);
        const shelf2 = 26.0 * Math.exp(-(r2 * r2) / (0.15 * 0.15));
        const peak2 = 36.0 * Math.exp(-(r2 * r2) / (0.068 * 0.068));

        // Sandy shoal tail on leeward side of south island
        const tailDist = distToSegment(u, v, 0.63, 0.69, 0.75, 0.63);
        const tail = 14.0 * Math.exp(-(tailDist * tailDist) / (0.025 * 0.025));

        b += shelf1 + peak1 + shelf2 + peak2 + tail + noise * 2.0;
      }

      terrain[idx + 0] = b;
      terrain[idx + 1] = concrete;
      terrain[idx + 2] = b; // initial b0
      terrain[idx + 3] = 0.0; // maxFloodDepth

      water[idx + 0] = Math.max(0.0, -b); // sea level at z = 0
      water[idx + 1] = 0.0;
      water[idx + 2] = 0.0;
      water[idx + 3] = 0.0;
    }
  }

  return { terrain, water };
}

export function generateFlatBasin(depthMeters: number): GeneratedMap {
  const n = GRID_SIZE;
  const terrain = new Float32Array(n * n * 4);
  const water = new Float32Array(n * n * 4);
  const b = -Math.abs(depthMeters);

  for (let i = 0; i < n * n; i++) {
    const idx = i * 4;
    terrain[idx + 0] = b;
    terrain[idx + 1] = 0.0;
    terrain[idx + 2] = b;
    terrain[idx + 3] = 0.0;

    water[idx + 0] = Math.abs(depthMeters);
    water[idx + 1] = 0.0;
    water[idx + 2] = 0.0;
    water[idx + 3] = 0.0;
  }

  return { terrain, water };
}
