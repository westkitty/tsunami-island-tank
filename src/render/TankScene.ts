import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  BuoyDef,
  GRID_SIZE,
  VERTICAL_SCALE,
  WORLD_SIZE
} from "../sim/constants";
import { BuoySample, ShallowWaterSim } from "../sim/ShallowWaterSim";

const TERRAIN_VERT = /* glsl */ `
precision highp float;

uniform sampler2D uTerrain;
uniform float uGridSize;
uniform float uVertScale;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec4 vTerrain;

vec4 sampleBilinear(sampler2D tex, vec2 uv) {
  vec2 f = uv * uGridSize - 0.5;
  vec2 i = floor(f);
  vec2 t = clamp(f - i, 0.0, 1.0);
  vec2 inv = vec2(1.0 / uGridSize);
  vec2 uv00 = clamp((i + 0.5) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec2 uv10 = clamp((i + vec2(1.5, 0.5)) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec2 uv01 = clamp((i + vec2(0.5, 1.5)) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec2 uv11 = clamp((i + vec2(1.5, 1.5)) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec4 c00 = texture2D(tex, uv00);
  vec4 c10 = texture2D(tex, uv10);
  vec4 c01 = texture2D(tex, uv01);
  vec4 c11 = texture2D(tex, uv11);
  return mix(mix(c00, c10, t.x), mix(c01, c11, t.x), t.y);
}

void main() {
  vUv = uv;
  vec4 t = sampleBilinear(uTerrain, uv);
  vTerrain = t;
  vec3 pos = position;
  pos.y = t.r * uVertScale;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TERRAIN_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uTerrain;
uniform float uGridSize;
uniform float uVertScale;
uniform float uWorldSize;
uniform float uShowHeatmap;
uniform vec3 uSunDir;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec4 vTerrain;

float sampleB(vec2 uv) {
  vec2 inv = vec2(1.0 / uGridSize);
  return texture2D(uTerrain, clamp(uv, inv * 0.5, 1.0 - inv * 0.5)).r;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 floodHeatmapColor(float depth) {
  float t = clamp(depth / 10.0, 0.0, 1.0);
  vec3 c0 = vec3(0.08, 0.85, 0.95);
  vec3 c1 = vec3(0.98, 0.90, 0.18);
  vec3 c2 = vec3(0.98, 0.42, 0.08);
  vec3 c3 = vec3(0.86, 0.06, 0.36);
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.60) return mix(c1, c2, (t - 0.25) / 0.35);
  return mix(c2, c3, (t - 0.60) / 0.40);
}

void main() {
  float inv = 1.0 / uGridSize;
  float b = vTerrain.r;
  float concrete = vTerrain.g;
  float b0 = vTerrain.b;
  float maxFlood = vTerrain.a;

  float bE = sampleB(vUv + vec2(inv, 0.0));
  float bW = sampleB(vUv - vec2(inv, 0.0));
  float bN = sampleB(vUv + vec2(0.0, inv));
  float bS = sampleB(vUv - vec2(0.0, inv));
  float cellWorld = uWorldSize / uGridSize;
  vec3 n = normalize(vec3(
    -(bE - bW) * uVertScale,
    2.0 * cellWorld,
    (bN - bS) * uVertScale
  ));

  float slope = 1.0 - clamp(n.y, 0.0, 1.0);
  float grain = (hash21(floor(vUv * 512.0)) - 0.5) * 0.055;

  vec3 abyssCol   = vec3(0.03, 0.09, 0.16);
  vec3 shelfCol   = vec3(0.14, 0.31, 0.36);
  vec3 shallowCol = vec3(0.68, 0.63, 0.47);
  vec3 wetSand    = vec3(0.58, 0.51, 0.37);
  vec3 drySand    = vec3(0.82, 0.74, 0.56);
  vec3 grassCol   = vec3(0.24, 0.44, 0.23);
  vec3 highland   = vec3(0.35, 0.42, 0.26);
  vec3 rockCol    = vec3(0.34, 0.33, 0.32);
  vec3 peakCol    = vec3(0.46, 0.44, 0.42);

  vec3 col;
  if (b < -14.0) {
    col = mix(abyssCol, shelfCol, smoothstep(-42.0, -14.0, b));
  } else if (b < -1.2) {
    col = mix(shelfCol, shallowCol, smoothstep(-14.0, -1.2, b));
  } else if (b < 0.8) {
    col = mix(shallowCol, wetSand, smoothstep(-1.2, 0.8, b));
  } else if (b < 3.8) {
    col = mix(wetSand, drySand, smoothstep(0.8, 3.8, b));
  } else if (b < 16.0) {
    col = mix(drySand, grassCol, smoothstep(3.5, 7.5, b));
    col = mix(col, highland, smoothstep(10.0, 16.0, b));
  } else {
    col = mix(highland, peakCol, smoothstep(16.0, 32.0, b));
  }

  col = mix(col, rockCol, smoothstep(0.12, 0.36, slope) * smoothstep(-3.0, 4.0, b));

  // Visible scour feedback where tsunami eroded loose sand
  float scour = clamp((b0 - b) * 0.55, 0.0, 1.0);
  if (scour > 0.06 && concrete < 0.3) {
    col = mix(col, vec3(0.38, 0.31, 0.22), scour * 0.65);
  }

  // Concrete seawall texture
  if (concrete > 0.15) {
    float rib = 0.92 + 0.08 * sin((vUv.x + vUv.y) * 260.0);
    vec3 wallCol = vec3(0.68, 0.71, 0.75) * rib;
    col = mix(col, wallCol, smoothstep(0.15, 0.55, concrete));
  }

  col += grain;

  vec3 sunDir = normalize(uSunDir);
  float ndl = max(dot(n, sunDir), 0.0);
  vec3 hemi = mix(vec3(0.16, 0.22, 0.28), vec3(0.50, 0.58, 0.68), n.y * 0.5 + 0.5);
  vec3 lit = col * (hemi * 0.68 + vec3(1.05, 1.00, 0.92) * ndl * 0.85);

  if (uShowHeatmap > 0.5 && b0 > 0.05 && maxFlood > 0.12) {
    vec3 hm = floodHeatmapColor(maxFlood);
    float contour = abs(fract(maxFlood) - 0.5);
    float line = 1.0 - smoothstep(0.42, 0.49, contour);
    hm *= (0.86 + 0.14 * line);
    float alpha = smoothstep(0.12, 0.55, maxFlood) * 0.84;
    lit = mix(lit, hm, alpha);
  }

  gl_FragColor = vec4(lit, 1.0);
}
`;

const WATER_VERT = /* glsl */ `
precision highp float;

uniform sampler2D uWater;
uniform sampler2D uTerrain;
uniform float uGridSize;
uniform float uVertScale;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec4 vWater;
varying vec4 vTerrain;

vec4 sampleBilinear(sampler2D tex, vec2 uv) {
  vec2 f = uv * uGridSize - 0.5;
  vec2 i = floor(f);
  vec2 t = clamp(f - i, 0.0, 1.0);
  vec2 inv = vec2(1.0 / uGridSize);
  vec2 uv00 = clamp((i + 0.5) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec2 uv10 = clamp((i + vec2(1.5, 0.5)) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec2 uv01 = clamp((i + vec2(0.5, 1.5)) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec2 uv11 = clamp((i + vec2(1.5, 1.5)) * inv, inv * 0.5, 1.0 - inv * 0.5);
  vec4 c00 = texture2D(tex, uv00);
  vec4 c10 = texture2D(tex, uv10);
  vec4 c01 = texture2D(tex, uv01);
  vec4 c11 = texture2D(tex, uv11);
  return mix(mix(c00, c10, t.x), mix(c01, c11, t.x), t.y);
}

void main() {
  vUv = uv;
  vec4 w = sampleBilinear(uWater, uv);
  vec4 t = sampleBilinear(uTerrain, uv);
  vWater = w;
  vTerrain = t;

  float eta = t.r + w.r;
  vec3 pos = position;
  pos.y = eta * uVertScale + (w.r > 0.02 ? 0.025 : -0.04);
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uWater;
uniform sampler2D uTerrain;
uniform float uGridSize;
uniform float uVertScale;
uniform float uWorldSize;
uniform float uTime;
uniform float uShowHeatmap;
uniform vec3 uSunDir;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec4 vWater;
varying vec4 vTerrain;

float sampleEta(vec2 uv) {
  vec2 inv = vec2(1.0 / uGridSize);
  vec2 c = clamp(uv, inv * 0.5, 1.0 - inv * 0.5);
  return texture2D(uTerrain, c).r + texture2D(uWater, c).r;
}

void main() {
  float h = vWater.r;
  if (h < 0.03) discard;

  float b = vTerrain.r;
  float b0 = vTerrain.b;
  float sed = vWater.a;
  float spd = (h > 0.06) ? length(vWater.gb) / h : 0.0;

  float inv = 1.0 / uGridSize;
  float etaC = b + h;
  float etaE = sampleEta(vUv + vec2(inv, 0.0));
  float etaW = sampleEta(vUv - vec2(inv, 0.0));
  float etaN = sampleEta(vUv + vec2(0.0, inv));
  float etaS = sampleEta(vUv - vec2(0.0, inv));

  float cellWorld = uWorldSize / uGridSize;
  float dEdX = (etaE - etaW) / (2.0 * cellWorld);
  float dEdZ = -(etaN - etaS) / (2.0 * cellWorld);
  float steepness = length(vec2(dEdX, dEdZ));

  float rip1 = sin(vWorldPos.x * 1.9 + uTime * 2.1 + vWorldPos.z * 1.1) * 0.018;
  float rip2 = cos(vWorldPos.z * 2.3 - uTime * 1.7 + vWorldPos.x * 0.8) * 0.016;

  vec3 n = normalize(vec3(
    -(etaE - etaW) * uVertScale * 1.35 + rip1,
    2.0 * cellWorld,
    (etaN - etaS) * uVertScale * 1.35 + rip2
  ));

  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 sunDir = normalize(uSunDir);

  vec3 shallowTurquoise = vec3(0.11, 0.78, 0.76);
  vec3 midCerulean      = vec3(0.04, 0.39, 0.62);
  vec3 deepAbyss        = vec3(0.02, 0.11, 0.25);

  float tShallow = smoothstep(0.5, 11.0, h);
  float tDeep    = smoothstep(10.0, 36.0, h);
  vec3 waterCol = mix(shallowTurquoise, midCerulean, tShallow);
  waterCol = mix(waterCol, deepAbyss, tDeep);

  float caustic = sin(vWorldPos.x * 2.6 + uTime * 2.4) * sin(vWorldPos.z * 2.8 - uTime * 1.9);
  float shallowCaustic = (1.0 - smoothstep(1.0, 12.0, h)) * smoothstep(0.35, 0.95, caustic);
  waterCol += vec3(0.16, 0.26, 0.24) * shallowCaustic * 0.55;

  if (sed > 0.05) {
    waterCol = mix(waterCol, vec3(0.62, 0.54, 0.38), clamp(sed * 0.32, 0.0, 0.55));
  }

  float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 4.0);
  fresnel = clamp(0.06 + 0.72 * fresnel, 0.0, 0.85);
  vec3 skyRefl = mix(vec3(0.42, 0.68, 0.88), vec3(0.84, 0.93, 0.99), clamp(fresnel * 1.2, 0.0, 1.0));

  vec3 col = mix(waterCol, skyRefl, fresnel * 0.72);

  vec3 halfVec = normalize(sunDir + viewDir);
  float spec = pow(max(dot(n, halfVec), 0.0), 140.0);
  col += vec3(1.0, 0.97, 0.88) * spec * 1.35;

  float froth = 0.55 + 0.45 * sin(vWorldPos.x * 3.1 + vWorldPos.z * 2.4 + uTime * 2.2) * cos(vWorldPos.x * 1.7 - vWorldPos.z * 3.7 - uTime * 1.5);
  float crestFoam = smoothstep(0.34, 0.95, steepness * 1.55) * smoothstep(0.65, 2.4, etaC) * (0.45 + 0.55 * froth);
  float surgeFoam = smoothstep(2.6, 6.8, spd) * smoothstep(0.08, 0.9, h) * (1.0 - smoothstep(3.5, 16.0, h)) * (0.55 + 0.45 * froth);
  float shoreSwash = (1.0 - smoothstep(0.04, 0.95, h)) * smoothstep(0.75, 2.4, spd);
  float foam = clamp(crestFoam * 0.92 + surgeFoam * 0.78 + shoreSwash * 0.88, 0.0, 1.0);

  col = mix(col, vec3(0.95, 0.98, 1.0), foam);

  float alpha = smoothstep(0.03, 0.25, h) * mix(0.76, 0.95, smoothstep(0.5, 18.0, h));
  alpha = max(alpha, foam * 0.92);
  if (uShowHeatmap > 0.5 && b0 > 0.05) {
    alpha *= 0.34;
  }

  gl_FragColor = vec4(col, alpha);
}
`;

export class TankScene {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private terrainMat: THREE.ShaderMaterial;
  private waterMat: THREE.ShaderMaterial;
  private raycaster = new THREE.Raycaster();
  private pickPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private buoyGroup = new THREE.Group();
  private buoyMeshes: Map<number, THREE.Group> = new Map();

  private brushRing: THREE.Mesh;
  private faultLine: THREE.Line;
  private faultLineGeo: THREE.BufferGeometry;

  private sunDir = new THREE.Vector3(0.55, 0.78, 0.32).normalize();

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#081321");
    this.scene.fog = new THREE.FogExp2("#081321", 0.0042);

    this.camera = new THREE.PerspectiveCamera(
      44,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.5,
      400
    );
    this.camera.position.set(-40, 38, 48);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.465;
    this.controls.minPolarAngle = 0.14;
    this.controls.minDistance = 24;
    this.controls.maxDistance = 128;
    this.controls.target.set(0, -1.5, 0);

    const hemi = new THREE.HemisphereLight("#bfe6ff", "#102438", 0.9);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight("#fff4e0", 1.35);
    dir.position.copy(this.sunDir).multiplyScalar(80);
    this.scene.add(dir);

    this.terrainMat = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERT,
      fragmentShader: TERRAIN_FRAG,
      uniforms: {
        uTerrain: { value: null },
        uGridSize: { value: GRID_SIZE },
        uVertScale: { value: VERTICAL_SCALE },
        uWorldSize: { value: WORLD_SIZE },
        uShowHeatmap: { value: 0.0 },
        uSunDir: { value: this.sunDir }
      }
    });

    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: true,
      uniforms: {
        uWater: { value: null },
        uTerrain: { value: null },
        uGridSize: { value: GRID_SIZE },
        uVertScale: { value: VERTICAL_SCALE },
        uWorldSize: { value: WORLD_SIZE },
        uTime: { value: 0.0 },
        uShowHeatmap: { value: 0.0 },
        uSunDir: { value: this.sunDir }
      }
    });

    const planeGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, GRID_SIZE - 1, GRID_SIZE - 1);
    planeGeo.rotateX(-Math.PI / 2);

    const terrainMesh = new THREE.Mesh(planeGeo, this.terrainMat);
    terrainMesh.renderOrder = 1;
    this.scene.add(terrainMesh);

    const waterMesh = new THREE.Mesh(planeGeo, this.waterMat);
    waterMesh.renderOrder = 2;
    this.scene.add(waterMesh);

    this.buildTankEnclosure();
    this.scene.add(this.buoyGroup);

    const ringGeo = new THREE.RingGeometry(0.86, 1.0, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false
    });
    this.brushRing = new THREE.Mesh(ringGeo, ringMat);
    this.brushRing.visible = false;
    this.brushRing.renderOrder = 10;
    this.scene.add(this.brushRing);

    this.faultLineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3()
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: "#fb923c",
      depthTest: false
    });
    this.faultLine = new THREE.Line(this.faultLineGeo, lineMat);
    this.faultLine.visible = false;
    this.faultLine.renderOrder = 11;
    this.scene.add(this.faultLine);
  }

  private buildTankEnclosure(): void {
    const baseY = -50 * VERTICAL_SCALE;
    const rimY = 5.5 * VERTICAL_SCALE;
    const half = WORLD_SIZE * 0.5;
    const wallHeight = rimY - baseY;

    const slabGeo = new THREE.BoxGeometry(WORLD_SIZE + 1.8, 1.6, WORLD_SIZE + 1.8);
    const slabMat = new THREE.MeshStandardMaterial({
      color: "#0b1523",
      roughness: 0.65,
      metalness: 0.35
    });
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.position.y = baseY - 0.85;
    this.scene.add(slab);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: "#7dd3fc",
      transparent: true,
      opacity: 0.10,
      roughness: 0.12,
      metalness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    const sideGeoNS = new THREE.PlaneGeometry(WORLD_SIZE, wallHeight);
    const north = new THREE.Mesh(sideGeoNS, glassMat);
    north.position.set(0, baseY + wallHeight * 0.5, -half);
    this.scene.add(north);

    const south = new THREE.Mesh(sideGeoNS, glassMat);
    south.position.set(0, baseY + wallHeight * 0.5, half);
    this.scene.add(south);

    const sideGeoEW = new THREE.PlaneGeometry(WORLD_SIZE, wallHeight);
    sideGeoEW.rotateY(Math.PI / 2);
    const east = new THREE.Mesh(sideGeoEW, glassMat);
    east.position.set(half, baseY + wallHeight * 0.5, 0);
    this.scene.add(east);

    const west = new THREE.Mesh(sideGeoEW, glassMat);
    west.position.set(-half, baseY + wallHeight * 0.5, 0);
    this.scene.add(west);

    const rimPts = [
      new THREE.Vector3(-half, rimY, -half),
      new THREE.Vector3(half, rimY, -half),
      new THREE.Vector3(half, rimY, half),
      new THREE.Vector3(-half, rimY, half),
      new THREE.Vector3(-half, rimY, -half)
    ];
    const rimGeo = new THREE.BufferGeometry().setFromPoints(rimPts);
    const rimLine = new THREE.Line(
      rimGeo,
      new THREE.LineBasicMaterial({ color: "#38bdf8", transparent: true, opacity: 0.45 })
    );
    this.scene.add(rimLine);
  }

  public bindSim(sim: ShallowWaterSim): void {
    this.terrainMat.uniforms.uTerrain.value = sim.terrainThreeTex;
    this.waterMat.uniforms.uWater.value = sim.waterThreeTex;
    this.waterMat.uniforms.uTerrain.value = sim.terrainThreeTex;
  }

  public setHeatmapVisible(visible: boolean): void {
    const v = visible ? 1.0 : 0.0;
    this.terrainMat.uniforms.uShowHeatmap.value = v;
    this.waterMat.uniforms.uShowHeatmap.value = v;
  }

  public uvToWorld(u: number, v: number, y = 0): THREE.Vector3 {
    return new THREE.Vector3((u - 0.5) * WORLD_SIZE, y, -(v - 0.5) * WORLD_SIZE);
  }

  public screenToUv(clientX: number, clientY: number): { u: number; v: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.pickPlane, hit)) return null;
    const u = hit.x / WORLD_SIZE + 0.5;
    const v = -hit.z / WORLD_SIZE + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return { u, v };
  }

  public updateBrushPreview(uv: { u: number; v: number } | null, radiusUv: number, color = "#38bdf8"): void {
    if (!uv) {
      this.brushRing.visible = false;
      return;
    }
    this.brushRing.visible = true;
    const pos = this.uvToWorld(uv.u, uv.v, 0.35);
    this.brushRing.position.copy(pos);
    const s = radiusUv * WORLD_SIZE;
    this.brushRing.scale.set(s, s, s);
    (this.brushRing.material as THREE.MeshBasicMaterial).color.set(color);
  }

  public updateLinePreview(
    p0: { u: number; v: number } | null,
    p1: { u: number; v: number } | null,
    color = "#fb923c"
  ): void {
    if (!p0 || !p1) {
      this.faultLine.visible = false;
      return;
    }
    this.faultLine.visible = true;
    const v0 = this.uvToWorld(p0.u, p0.v, 0.65);
    const v1 = this.uvToWorld(p1.u, p1.v, 0.65);
    this.faultLineGeo.setFromPoints([v0, v1]);
    (this.faultLine.material as THREE.LineBasicMaterial).color.set(color);
  }

  public syncBuoys(buoys: BuoyDef[], samples: BuoySample[]): void {
    const activeIds = new Set(buoys.map((b) => b.id));
    for (const [id, mesh] of this.buoyMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.buoyGroup.remove(mesh);
        this.buoyMeshes.delete(id);
      }
    }

    buoys.forEach((b, idx) => {
      let grp = this.buoyMeshes.get(b.id);
      if (!grp) {
        grp = new THREE.Group();
        const floatGeo = new THREE.TorusGeometry(0.52, 0.16, 10, 20);
        floatGeo.rotateX(Math.PI / 2);
        const floatMat = new THREE.MeshStandardMaterial({
          color: b.color,
          emissive: b.color,
          emissiveIntensity: 0.35,
          roughness: 0.3
        });
        const floatMesh = new THREE.Mesh(floatGeo, floatMat);
        grp.add(floatMesh);

        const mast = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.08, 1.5, 8),
          new THREE.MeshStandardMaterial({ color: "#e2e8f0", roughness: 0.3 })
        );
        mast.position.y = 0.75;
        grp.add(mast);

        const beacon = new THREE.Mesh(
          new THREE.SphereGeometry(0.24, 12, 12),
          new THREE.MeshBasicMaterial({ color: b.color })
        );
        beacon.position.y = 1.6;
        grp.add(beacon);

        this.buoyGroup.add(grp);
        this.buoyMeshes.set(b.id, grp);
      }

      const sample = samples[idx];
      const y = sample ? sample.eta * VERTICAL_SCALE + 0.18 : 0.18;
      const wp = this.uvToWorld(b.u, b.v, y);
      grp.position.copy(wp);
    });
  }

  public setCameraPose(pos: [number, number, number], target: [number, number, number]): void {
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.controls.target.set(target[0], target[1], target[2]);
    this.controls.update();
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  public render(elapsedSeconds: number): void {
    this.waterMat.uniforms.uTime.value = elapsedSeconds;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
