export const PASS_VERT = /* glsl */ `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/**
 * 2D Nonlinear Shallow-Water Equations (Saint-Venant)
 * Audusse (2004) Hydrostatic Reconstruction + Rusanov (Local Lax-Friedrichs) Flux
 * Well-balanced for lake-at-rest over steep cliffs & wet/dry shorelines.
 */
export const SWE_STEP_FRAG = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uWater;   // R: h, G: qx, B: qy, A: sediment
uniform sampler2D uTerrain; // R: b, G: concrete, B: b0, A: maxFlood
uniform vec2 uTexel;
uniform float uDx;
uniform float uDt;
uniform float uGravity;
uniform float uFriction;
uniform float uSponge;      // 1.0 = absorbing edges, 0.0 = open/reflective test mode
uniform float uErosionOn;

in vec2 vUv;
out vec4 outWater;

vec2 getVel(float h, vec2 q) {
  if (h < 1e-4) return vec2(0.0);
  float denom = h * h + 1e-6;
  vec2 u = q * (h / denom);
  float spd = length(u);
  if (spd > 45.0) {
    u *= (45.0 / spd);
  }
  return u;
}

// Returns vec4(Fh, Fqx, Fqy, hReconstructedOnLeftOrRight)
void fluxX(
  float hL0, float bL, vec2 qL0,
  float hR0, float bR, vec2 qR0,
  out float Fh, out float Fqx, out float Fqy, out float hL, out float hR
) {
  float bStar = max(bL, bR);
  hL = max(0.0, hL0 + bL - bStar);
  hR = max(0.0, hR0 + bR - bStar);

  vec2 uL = getVel(hL0, qL0);
  vec2 uR = getVel(hR0, qR0);

  float qxL = hL * uL.x;
  float qyL = hL * uL.y;
  float qxR = hR * uR.x;
  float qyR = hR * uR.y;

  float a = max(abs(uL.x) + sqrt(uGravity * hL), abs(uR.x) + sqrt(uGravity * hR));

  Fh  = 0.5 * (qxL + qxR) - 0.5 * a * (hR - hL);
  Fqx = 0.5 * (qxL * uL.x + 0.5 * uGravity * hL * hL + qxR * uR.x + 0.5 * uGravity * hR * hR) - 0.5 * a * (qxR - qxL);
  Fqy = 0.5 * (qxL * uL.y + qxR * uR.y) - 0.5 * a * (qyR - qyL);
}

void fluxY(
  float hS0, float bS, vec2 qS0,
  float hN0, float bN, vec2 qN0,
  out float Fh, out float Fqx, out float Fqy, out float hS, out float hN
) {
  float bStar = max(bS, bN);
  hS = max(0.0, hS0 + bS - bStar);
  hN = max(0.0, hN0 + bN - bStar);

  vec2 uS = getVel(hS0, qS0);
  vec2 uN = getVel(hN0, qN0);

  float qxS = hS * uS.x;
  float qyS = hS * uS.y;
  float qxN = hN * uN.x;
  float qyN = hN * uN.y;

  float a = max(abs(uS.y) + sqrt(uGravity * hS), abs(uN.y) + sqrt(uGravity * hN));

  Fh  = 0.5 * (qyS + qyN) - 0.5 * a * (hN - hS);
  Fqx = 0.5 * (qyS * uS.x + qyN * uN.x) - 0.5 * a * (qxN - qxS);
  Fqy = 0.5 * (qyS * uS.y + 0.5 * uGravity * hS * hS + qyN * uN.y + 0.5 * uGravity * hN * hN) - 0.5 * a * (qyN - qyS);
}

void main() {
  vec2 uvC = vUv;
  vec2 uvE = clamp(vUv + vec2(uTexel.x, 0.0), uTexel * 0.5, 1.0 - uTexel * 0.5);
  vec2 uvW = clamp(vUv - vec2(uTexel.x, 0.0), uTexel * 0.5, 1.0 - uTexel * 0.5);
  vec2 uvN = clamp(vUv + vec2(0.0, uTexel.y), uTexel * 0.5, 1.0 - uTexel * 0.5);
  vec2 uvS = clamp(vUv - vec2(0.0, uTexel.y), uTexel * 0.5, 1.0 - uTexel * 0.5);

  vec4 wC = texture(uWater, uvC);
  vec4 wE = texture(uWater, uvE);
  vec4 wW = texture(uWater, uvW);
  vec4 wN = texture(uWater, uvN);
  vec4 wS = texture(uWater, uvS);

  vec4 tC = texture(uTerrain, uvC);
  float bC = tC.r;
  float bE = texture(uTerrain, uvE).r;
  float bW = texture(uTerrain, uvW).r;
  float bN = texture(uTerrain, uvN).r;
  float bS = texture(uTerrain, uvS).r;

  float FhE, FqxE, FqyE, hEL, hER;
  fluxX(wC.r, bC, wC.gb, wE.r, bE, wE.gb, FhE, FqxE, FqyE, hEL, hER);

  float FhW, FqxW, FqyW, hWL, hWR;
  fluxX(wW.r, bW, wW.gb, wC.r, bC, wC.gb, FhW, FqxW, FqyW, hWL, hWR);

  float FhN, FqxN, FqyN, hNS, hNN;
  fluxY(wC.r, bC, wC.gb, wN.r, bN, wN.gb, FhN, FqxN, FqyN, hNS, hNN);

  float FhS, FqxS, FqyS, hSS, hSN;
  fluxY(wS.r, bS, wS.gb, wC.r, bC, wC.gb, FhS, FqxS, FqyS, hSS, hSN);

  float invDx = 1.0 / uDx;
  float dh  = -((FhE - FhW) + (FhN - FhS)) * invDx;
  float dqx = -((FqxE - FqxW) + (FqxN - FqxS)) * invDx + 0.5 * uGravity * (hEL * hEL - hWR * hWR) * invDx;
  float dqy = -((FqyE - FqyW) + (FqyN - FqyS)) * invDx + 0.5 * uGravity * (hNS * hNS - hSN * hSN) * invDx;

  float hNew = wC.r + uDt * dh;
  vec2 qNew = wC.gb + uDt * vec2(dqx, dqy);

  // Wet/dry positivity guard
  if (hNew <= 1e-4) {
    hNew = 0.0;
    qNew = vec2(0.0);
  } else {
    // Semi-implicit bottom friction
    vec2 u = getVel(hNew, qNew);
    float spd = length(u);
    float drag = uFriction * spd / max(hNew, 0.35);
    qNew /= (1.0 + drag * uDt);

    // Extra gentle damping on ultra-thin swash films (< 6 cm)
    if (hNew < 0.06) {
      qNew *= 0.85;
    }

    // Clamp max velocity
    float newSpd = length(qNew) / hNew;
    if (newSpd > 45.0) {
      qNew *= (45.0 / newSpd);
    }
  }

  // Upwind sediment advection + local scour/deposition coupling
  vec2 velC = getVel(wC.r, wC.gb);
  vec2 backUv = clamp(vUv - velC * (uDt * invDx * uTexel.x * 256.0), uTexel * 0.5, 1.0 - uTexel * 0.5);
  float sed = texture(uWater, backUv).a * 0.996;
  if (uErosionOn > 0.5 && hNew > 0.08) {
    float erodible = 1.0 - smoothstep(0.15, 0.45, tC.g);
    float spd = length(getVel(hNew, qNew));
    if (spd > 1.7 && hNew < 20.0) {
      sed += erodible * min(0.18, 0.045 * (spd - 1.7) * uDt);
    } else if (spd < 1.1 && sed > 0.0) {
      sed = max(0.0, sed - erodible * 0.14 * sed * (1.0 - spd / 1.1) * uDt);
    }
  }
  sed = clamp(sed, 0.0, 4.0);

  // Absorbing sponge boundary on outer 10 cells
  if (uSponge > 0.5) {
    float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)) / uTexel.x;
    if (edgeDist < 10.0) {
      float s = 1.0 - edgeDist / 10.0;
      float damp = s * s * 0.085;
      float hRest = max(0.0, -bC);
      hNew = mix(hNew, hRest, damp);
      qNew *= (1.0 - damp * 1.6);
    }
  }

  // Hard NaN / Inf guard
  if (isnan(hNew) || isinf(hNew)) hNew = max(0.0, -bC);
  if (isnan(qNew.x) || isinf(qNew.x)) qNew.x = 0.0;
  if (isnan(qNew.y) || isinf(qNew.y)) qNew.y = 0.0;
  if (isnan(sed) || isinf(sed)) sed = 0.0;

  outWater = vec4(max(0.0, hNew), qNew.x, qNew.y, sed);
}
`;

/**
 * Sediment erosion + deposition + Max Flood Depth tracking pass on terrainTex
 */
export const EROSION_FRAG = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uTerrain; // R: b, G: concrete, B: b0, A: maxFlood
uniform sampler2D uWater;   // R: h, G: qx, B: qy, A: sediment
uniform vec2 uTexel;
uniform float uDt;
uniform float uErosionOn;

in vec2 vUv;
out vec4 outTerrain;

void main() {
  vec4 tC = texture(uTerrain, vUv);
  vec4 wC = texture(uWater, vUv);

  float b = tC.r;
  float concrete = tC.g;
  float b0 = tC.b;
  float maxFlood = tC.a;

  float h = wC.r;
  float spd = (h > 0.08) ? length(wC.gb) / h : 0.0;

  // Track Max Flood Depth on initially dry land cells
  if (b0 > 0.05 && h > 0.04) {
    maxFlood = max(maxFlood, h);
  }

  if (uErosionOn > 0.5) {
    float erodible = 1.0 - smoothstep(0.15, 0.45, concrete);
    if (erodible > 0.01 && h > 0.08) {
      // Scour loose sand/spits under high-speed shallow surges
      float erode = 0.0;
      if (spd > 1.7 && h < 20.0) {
        erode = erodible * min(0.16, 0.032 * (spd - 1.7) * uDt);
      }
      // Deposit suspended sediment as flow slows
      float dep = 0.0;
      if (spd < 1.15 && wC.a > 0.01) {
        dep = erodible * min(0.08, 0.085 * wC.a * (1.0 - spd / 1.15) * uDt);
      }
      b = b - erode + dep;

      // Gentle slope relaxation (angle of repose) only on eroded cells
      float bE = texture(uTerrain, clamp(vUv + vec2(uTexel.x, 0.0), uTexel * 0.5, 1.0 - uTexel * 0.5)).r;
      float bW = texture(uTerrain, clamp(vUv - vec2(uTexel.x, 0.0), uTexel * 0.5, 1.0 - uTexel * 0.5)).r;
      float bN = texture(uTerrain, clamp(vUv + vec2(0.0, uTexel.y), uTexel * 0.5, 1.0 - uTexel * 0.5)).r;
      float bS = texture(uTerrain, clamp(vUv - vec2(0.0, uTexel.y), uTexel * 0.5, 1.0 - uTexel * 0.5)).r;
      float avg = 0.25 * (bE + bW + bN + bS);
      if (abs(b - b0) > 0.08) {
        b = mix(b, avg, 0.015 * erodible);
      }

      // Prevent runaway scouring deeper than 8m below original bed
      b = clamp(b, max(-60.0, b0 - 8.0), min(65.0, b0 + 6.0));
    }
  }

  if (isnan(b) || isinf(b)) b = b0;
  if (isnan(maxFlood) || isinf(maxFlood)) maxFlood = 0.0;

  outTerrain = vec4(b, concrete, b0, maxFlood);
}
`;

/**
 * Interactive terrain sculpting & fault/landslide modifier
 * Mode:
 *  1 = Raise island
 *  2 = Lower / dig
 *  3 = Concrete seawall
 *  4 = Fault-line rupture (uplift/subsidence dipole)
 *  5 = Submarine landslide (slump mass downslope)
 *  6 = Clear maxFlood heatmap
 */
export const BRUSH_TERRAIN_FRAG = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uTerrain;
uniform int uMode;
uniform vec2 uP0;      // center or fault start UV
uniform vec2 uP1;      // fault end or landslide direction UV
uniform float uRadius; // UV radius
uniform float uStrength;

in vec2 vUv;
out vec4 outTerrain;

void main() {
  vec4 t = texture(uTerrain, vUv);
  float b = t.r;
  float concrete = t.g;
  float b0 = t.b;
  float maxFlood = t.a;

  if (uMode == 1 || uMode == 2) {
    float d = length(vUv - uP0);
    if (d < uRadius) {
      float falloff = exp(-(d * d) / (0.32 * uRadius * uRadius));
      float delta = (uMode == 1 ? 1.0 : -1.0) * uStrength * falloff;
      b = clamp(b + delta, -55.0, 58.0);
      b0 = b;
      if (uMode == 2) {
        concrete *= (1.0 - smoothstep(0.0, uRadius * 0.8, uRadius - d) * 0.8);
      }
      if (b <= 0.05) maxFlood = 0.0;
    }
  } else if (uMode == 3) {
    // Concrete seawall brush
    float d = length(vUv - uP0);
    if (d < uRadius) {
      float falloff = 1.0 - smoothstep(uRadius * 0.45, uRadius, d);
      float targetH = max(b + uStrength * falloff, 6.8 * falloff + b * (1.0 - falloff));
      b = clamp(max(b, targetH), -55.0, 45.0);
      b0 = b;
      concrete = max(concrete, smoothstep(0.25, 0.7, falloff));
    }
  } else if (uMode == 4) {
    // Tectonic fault-line rupture (dipole uplift on one side, subsidence on other)
    vec2 seg = uP1 - uP0;
    float segLen = max(length(seg), 1e-4);
    vec2 tangent = seg / segLen;
    vec2 normal = vec2(-tangent.y, tangent.x);
    vec2 rel = vUv - uP0;
    float along = dot(rel, tangent);
    float perp = dot(rel, normal);

    // Taper smoothly past ends of fault segment
    float endDist = 0.0;
    if (along < 0.0) endDist = -along;
    else if (along > segLen) endDist = along - segLen;
    float alongMask = exp(-(endDist * endDist) / (0.0045));

    // Classic Okada-inspired asymmetric dipole profile
    float w = max(uRadius, 0.055);
    float dipole = (perp / w) * exp(0.5 - 0.5 * (perp * perp) / (w * w));
    float disp = uStrength * dipole * alongMask;
    b = clamp(b + disp, -60.0, 62.0);
    b0 = clamp(b0 + disp, -60.0, 62.0);
  } else if (uMode == 5) {
    // Submarine landslide slump: removes mass upslope, deposits downslope
    vec2 dir = normalize(uP1 - uP0 + vec2(1e-5, 0.0));
    float r = max(uRadius, 0.05);
    float dUp = length(vUv - (uP0 - dir * r * 0.45));
    float dDown = length(vUv - (uP0 + dir * r * 0.75));
    float erodible = 1.0 - smoothstep(0.15, 0.45, concrete);
    float slump = erodible * uStrength * (
      -exp(-(dUp * dUp) / (0.35 * r * r)) +
       0.85 * exp(-(dDown * dDown) / (0.45 * r * r))
    );
    b = clamp(b + slump, -60.0, 60.0);
    b0 = b;
  } else if (uMode == 6) {
    maxFlood = 0.0;
  }

  outTerrain = vec4(b, concrete, b0, maxFlood);
}
`;

/**
 * Water impulse / synchronization modifier
 * Mode:
 *  1 = Sync water after terrain raise/lower (prevent artificial water creation on new land)
 *  4 = Fault-line rupture water-column impulse (lifts water with seabed!)
 *  5 = Submarine landslide directional wave pulse
 *  6 = Meteor splash radial crater + outward momentum ring
 *  7 = Headless physics test: clean 1D planar Gaussian wave pulse in +X with matching qx = c * dh
 */
export const BRUSH_WATER_FRAG = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uWater;
uniform sampler2D uTerrain;
uniform int uMode;
uniform vec2 uP0;
uniform vec2 uP1;
uniform float uRadius;
uniform float uStrength;
uniform float uGravity;

in vec2 vUv;
out vec4 outWater;

void main() {
  vec4 w = texture(uWater, vUv);
  float b = texture(uTerrain, vUv).r;
  float h = w.r;
  vec2 q = w.gb;
  float sed = w.a;

  if (uMode == 1) {
    // Keep water surface smooth when sculpting underwater; dry out raised land
    float d = length(vUv - uP0);
    if (d < uRadius * 1.15) {
      if (b > 0.0) {
        h = max(0.0, min(h, max(0.0, 0.0 - b)));
        if (h <= 0.01) q = vec2(0.0);
      } else {
        // Gently fill newly dug basin below sea level
        float targetH = max(0.0, -b);
        if (h < targetH * 0.25 && h < 0.5) {
          h = targetH;
        }
      }
    }
  } else if (uMode == 4) {
    // Fault-line rupture: instantaneous seabed displacement lifts/drops overlying ocean column
    if (h > 0.1) {
      vec2 seg = uP1 - uP0;
      float segLen = max(length(seg), 1e-4);
      vec2 tangent = seg / segLen;
      vec2 normal = vec2(-tangent.y, tangent.x);
      vec2 rel = vUv - uP0;
      float along = dot(rel, tangent);
      float perp = dot(rel, normal);

      float endDist = 0.0;
      if (along < 0.0) endDist = -along;
      else if (along > segLen) endDist = along - segLen;
      float alongMask = exp(-(endDist * endDist) / (0.0045));

      float wWidth = max(uRadius, 0.055);
      float dipole = (perp / wWidth) * exp(0.5 - 0.5 * (perp * perp) / (wWidth * wWidth));
      float dh = uStrength * dipole * alongMask;
      h = max(0.0, h + dh);
      // Slight initial directional push perpendicular to fault
      q += normal * (dh * sqrt(uGravity * max(h, 1.0)) * 0.25);
    }
  } else if (uMode == 5) {
    // Submarine landslide directional tsunami wave
    if (h > 0.2) {
      vec2 dir = normalize(uP1 - uP0 + vec2(1e-5, 0.0));
      float r = max(uRadius, 0.055);
      float dUp = length(vUv - (uP0 - dir * r * 0.45));
      float dDown = length(vUv - (uP0 + dir * r * 0.65));
      float dh = uStrength * (
        -0.75 * exp(-(dUp * dUp) / (0.35 * r * r)) +
         1.15 * exp(-(dDown * dDown) / (0.42 * r * r))
      );
      h = max(0.0, h + dh);
      float c = sqrt(uGravity * max(h, 1.0));
      q += dir * (max(0.0, dh) * c * 0.85);
      sed = min(4.0, sed + 1.2 * exp(-(dDown * dDown) / (0.45 * r * r)));
    }
  } else if (uMode == 6) {
    // Meteor splash: dramatic radial crater + outward momentum ring
    float d = length(vUv - uP0);
    float r = max(uRadius, 0.045);
    if (d < r * 2.8 && h > 0.05) {
      float core = exp(-(d * d) / (0.28 * r * r));
      float ring = exp(-pow(d - r * 0.95, 2.0) / (0.18 * r * r));
      float dh = -uStrength * 1.15 * core + uStrength * 0.85 * ring;
      h = max(0.0, h + dh);
      vec2 radial = (d > 1e-4) ? (vUv - uP0) / d : vec2(0.0);
      float c = sqrt(uGravity * max(h, 1.0));
      q += radial * (uStrength * 0.85 * ring * c);
      sed = min(4.0, sed + 1.5 * core);
    }
  } else if (uMode == 7) {
    // Physics verification: clean 1D planar Gaussian wave propagating in +X
    // uP0.x = center U, uRadius = sigma U, uStrength = amplitude (m)
    float du = vUv.x - uP0.x;
    float gauss = exp(-(du * du) / (2.0 * uRadius * uRadius));
    float dh = uStrength * gauss;
    float c = sqrt(uGravity * max(h, 0.1));
    h = max(0.0, h + dh);
    q.x += dh * c; // purely right-going Riemann invariant!
  }

  outWater = vec4(h, q.x, q.y, sed);
}
`;

/**
 * Tiny 8x1 FBO buoy sampler: reads waterTex + terrainTex at up to 8 buoy UVs
 * Output: R = eta (b + h), G = h, B = b, A = speed
 */
export const BUOY_SAMPLE_FRAG = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uWater;
uniform sampler2D uTerrain;
uniform vec2 uBuoyUVs[8];

in vec2 vUv;
out vec4 outSample;

void main() {
  int idx = clamp(int(floor(vUv.x * 8.0)), 0, 7);
  vec2 uv = clamp(uBuoyUVs[idx], vec2(0.002), vec2(0.998));
  vec4 w = texture(uWater, uv);
  vec4 t = texture(uTerrain, uv);
  float h = w.r;
  float b = t.r;
  float eta = (h > 0.01) ? (b + h) : b;
  float spd = (h > 0.05) ? length(w.gb) / h : 0.0;
  outSample = vec4(eta, h, b, spd);
}
`;
