import * as THREE from "three";
import {
  CFL_LIMIT,
  DX,
  GRAVITY,
  GRID_SIZE,
  PresetId
} from "./constants";
import { generateFlatBasin, generatePresetMap } from "./presets";
import {
  BRUSH_TERRAIN_FRAG,
  BRUSH_WATER_FRAG,
  BUOY_SAMPLE_FRAG,
  EROSION_FRAG,
  PASS_VERT,
  SWE_STEP_FRAG
} from "./shaders";

interface PingPong {
  read: WebGLTexture;
  write: WebGLTexture;
  fboRead: WebGLFramebuffer;
  fboWrite: WebGLFramebuffer;
}

export interface BuoySample {
  eta: number;
  h: number;
  b: number;
  speed: number;
}

export class ShallowWaterSim {
  public readonly gl: WebGL2RenderingContext;
  public readonly size = GRID_SIZE;
  public readonly dx = DX;
  public readonly gravity = GRAVITY;
  public readonly useFloat32: boolean;

  private waterPP: PingPong;
  private terrainPP: PingPong;
  private buoyTex: WebGLTexture;
  private buoyFbo: WebGLFramebuffer;
  private buoyReadBuffer = new Float32Array(8 * 4);

  private quadVao: WebGLVertexArrayObject;
  private progSwe: WebGLProgram;
  private progErosion: WebGLProgram;
  private progBrushTerrain: WebGLProgram;
  private progBrushWater: WebGLProgram;
  private progBuoy: WebGLProgram;

  // Three.js external textures wrapping our raw WebGL2 textures
  public readonly waterThreeTex: THREE.Texture;
  public readonly terrainThreeTex: THREE.Texture;
  private renderer: THREE.WebGLRenderer;

  public simTime = 0;
  public erosionEnabled = true;
  public spongeEnabled = true;
  public friction = 0.0014;
  public maxDepthEstimate = 45.0;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!(gl instanceof WebGL2RenderingContext)) {
      throw new Error("WebGL2 is required for The Tsunami & Island Tank");
    }
    this.gl = gl;

    const extFloat = gl.getExtension("EXT_color_buffer_float");
    const extHalf = gl.getExtension("EXT_color_buffer_half_float");
    gl.getExtension("OES_texture_float_linear");

    this.useFloat32 = Boolean(extFloat);
    if (!this.useFloat32 && !extHalf) {
      throw new Error("Floating-point render targets (EXT_color_buffer_float) are not supported");
    }

    this.quadVao = this.createFullscreenQuad();
    this.progSwe = this.compileProgram(PASS_VERT, SWE_STEP_FRAG);
    this.progErosion = this.compileProgram(PASS_VERT, EROSION_FRAG);
    this.progBrushTerrain = this.compileProgram(PASS_VERT, BRUSH_TERRAIN_FRAG);
    this.progBrushWater = this.compileProgram(PASS_VERT, BRUSH_WATER_FRAG);
    this.progBuoy = this.compileProgram(PASS_VERT, BUOY_SAMPLE_FRAG);

    this.waterPP = this.createPingPong(this.size, this.size);
    this.terrainPP = this.createPingPong(this.size, this.size);

    this.buoyTex = this.createFloatTexture(8, 1);
    this.buoyFbo = this.createFbo(this.buoyTex);

    // Wrap raw WebGLTextures as Three.js textures
    this.waterThreeTex = new THREE.Texture();
    this.terrainThreeTex = new THREE.Texture();
    this.syncThreeTextures();
  }

  private createFullscreenQuad(): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return vao;
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(sh);
      throw new Error(`Shader compile error: ${info}`);
    }
    return sh;
  }

  private compileProgram(vertSrc: string, fragSrc: string): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vertSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, "aPos");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(prog);
      throw new Error(`Program link error: ${info}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  private createFloatTexture(w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const internalFmt = this.useFloat32 ? gl.RGBA32F : gl.RGBA16F;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  private createFbo(tex: WebGLTexture): WebGLFramebuffer {
    const gl = this.gl;
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return fbo;
  }

  private createPingPong(w: number, h: number): PingPong {
    const read = this.createFloatTexture(w, h);
    const write = this.createFloatTexture(w, h);
    return {
      read,
      write,
      fboRead: this.createFbo(read),
      fboWrite: this.createFbo(write)
    };
  }

  private swap(pp: PingPong): void {
    const t = pp.read;
    pp.read = pp.write;
    pp.write = t;
    const f = pp.fboRead;
    pp.fboRead = pp.fboWrite;
    pp.fboWrite = f;
  }

  private syncThreeTextures(): void {
    const wProps = this.renderer.properties.get(this.waterThreeTex) as { __webglTexture?: WebGLTexture; __webglInit?: boolean };
    wProps.__webglTexture = this.waterPP.read;
    wProps.__webglInit = true;

    const tProps = this.renderer.properties.get(this.terrainThreeTex) as { __webglTexture?: WebGLTexture; __webglInit?: boolean };
    tProps.__webglTexture = this.terrainPP.read;
    tProps.__webglInit = true;
  }

  private uploadToPingPong(pp: PingPong, data: Float32Array): void {
    const gl = this.gl;
    const internalFmt = this.useFloat32 ? gl.RGBA32F : gl.RGBA16F;
    gl.bindTexture(gl.TEXTURE_2D, pp.read);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, this.size, this.size, 0, gl.RGBA, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, pp.write);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, this.size, this.size, 0, gl.RGBA, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  public loadPreset(preset: PresetId): void {
    const { terrain, water } = generatePresetMap(preset);
    this.uploadToPingPong(this.terrainPP, terrain);
    this.uploadToPingPong(this.waterPP, water);
    this.simTime = 0;
    this.maxDepthEstimate = 45.0;
    this.erosionEnabled = true;
    this.spongeEnabled = true;
    this.friction = 0.0014;
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public loadFlatBasin(depthMeters: number): void {
    const { terrain, water } = generateFlatBasin(depthMeters);
    this.uploadToPingPong(this.terrainPP, terrain);
    this.uploadToPingPong(this.waterPP, water);
    this.simTime = 0;
    this.maxDepthEstimate = Math.max(depthMeters, 5.0);
    this.erosionEnabled = false;
    this.spongeEnabled = false;
    this.friction = 0.0;
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  private runQuadPass(
    fbo: WebGLFramebuffer,
    w: number,
    h: number,
    prog: WebGLProgram,
    setup: (gl: WebGL2RenderingContext, prog: WebGLProgram) => void
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(prog);
    setup(gl, prog);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Advances simulation by physical seconds (automatically CFL-clamped into substeps)
   */
  public step(totalSeconds: number, maxSubsteps = 8): number {
    const cMax = Math.sqrt(this.gravity * Math.max(this.maxDepthEstimate + 15.0, 20.0)) + 12.0;
    const dtCfl = (CFL_LIMIT * this.dx) / cMax;
    const steps = Math.max(1, Math.min(maxSubsteps, Math.ceil(totalSeconds / dtCfl)));
    const dt = Math.min(dtCfl, totalSeconds / steps);

    for (let s = 0; s < steps; s++) {
      this.runQuadPass(this.waterPP.fboWrite, this.size, this.size, this.progSwe, (gl, p) => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.waterPP.read);
        gl.uniform1i(gl.getUniformLocation(p, "uWater"), 0);

        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.terrainPP.read);
        gl.uniform1i(gl.getUniformLocation(p, "uTerrain"), 1);

        gl.uniform2f(gl.getUniformLocation(p, "uTexel"), 1 / this.size, 1 / this.size);
        gl.uniform1f(gl.getUniformLocation(p, "uDx"), this.dx);
        gl.uniform1f(gl.getUniformLocation(p, "uDt"), dt);
        gl.uniform1f(gl.getUniformLocation(p, "uGravity"), this.gravity);
        gl.uniform1f(gl.getUniformLocation(p, "uFriction"), this.friction);
        gl.uniform1f(gl.getUniformLocation(p, "uSponge"), this.spongeEnabled ? 1.0 : 0.0);
        gl.uniform1f(gl.getUniformLocation(p, "uErosionOn"), this.erosionEnabled ? 1.0 : 0.0);
      });
      this.swap(this.waterPP);
      this.simTime += dt;
    }

    // One terrain erosion + Max Flood Depth update pass per frame
    const frameDt = dt * steps;
    this.runQuadPass(this.terrainPP.fboWrite, this.size, this.size, this.progErosion, (gl, p) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.terrainPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uTerrain"), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.waterPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uWater"), 1);

      gl.uniform2f(gl.getUniformLocation(p, "uTexel"), 1 / this.size, 1 / this.size);
      gl.uniform1f(gl.getUniformLocation(p, "uDt"), frameDt);
      gl.uniform1f(gl.getUniformLocation(p, "uErosionOn"), this.erosionEnabled ? 1.0 : 0.0);
    });
    this.swap(this.terrainPP);

    this.syncThreeTextures();
    this.renderer.resetState();
    return frameDt;
  }

  private applyTerrainBrush(
    mode: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    radius: number,
    strength: number
  ): void {
    this.runQuadPass(this.terrainPP.fboWrite, this.size, this.size, this.progBrushTerrain, (gl, p) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.terrainPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uTerrain"), 0);
      gl.uniform1i(gl.getUniformLocation(p, "uMode"), mode);
      gl.uniform2f(gl.getUniformLocation(p, "uP0"), u0, v0);
      gl.uniform2f(gl.getUniformLocation(p, "uP1"), u1, v1);
      gl.uniform1f(gl.getUniformLocation(p, "uRadius"), radius);
      gl.uniform1f(gl.getUniformLocation(p, "uStrength"), strength);
    });
    this.swap(this.terrainPP);
  }

  private applyWaterBrush(
    mode: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    radius: number,
    strength: number
  ): void {
    this.runQuadPass(this.waterPP.fboWrite, this.size, this.size, this.progBrushWater, (gl, p) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.waterPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uWater"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.terrainPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uTerrain"), 1);
      gl.uniform1i(gl.getUniformLocation(p, "uMode"), mode);
      gl.uniform2f(gl.getUniformLocation(p, "uP0"), u0, v0);
      gl.uniform2f(gl.getUniformLocation(p, "uP1"), u1, v1);
      gl.uniform1f(gl.getUniformLocation(p, "uRadius"), radius);
      gl.uniform1f(gl.getUniformLocation(p, "uStrength"), strength);
      gl.uniform1f(gl.getUniformLocation(p, "uGravity"), this.gravity);
    });
    this.swap(this.waterPP);
  }

  public sculptTerrain(mode: "raise" | "lower" | "seawall", u: number, v: number, radius = 0.045, strength = 1.6): void {
    const modeId = mode === "raise" ? 1 : mode === "lower" ? 2 : 3;
    this.applyTerrainBrush(modeId, u, v, u, v, radius, strength);
    this.applyWaterBrush(1, u, v, u, v, radius, strength);
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public triggerFaultRupture(u0: number, v0: number, u1: number, v1: number, slip = 5.5): void {
    this.applyTerrainBrush(4, u0, v0, u1, v1, 0.065, slip);
    this.applyWaterBrush(4, u0, v0, u1, v1, 0.065, slip);
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public triggerLandslide(u0: number, v0: number, u1: number, v1: number, strength = 4.5): void {
    this.applyTerrainBrush(5, u0, v0, u1, v1, 0.06, strength);
    this.applyWaterBrush(5, u0, v0, u1, v1, 0.06, strength);
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public triggerMeteorSplash(u: number, v: number, strength = 8.5): void {
    this.applyWaterBrush(6, u, v, u, v, 0.048, strength);
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public triggerPlanarTestWave(centerU: number, sigmaU: number, amplitudeMeters: number): void {
    this.applyWaterBrush(7, centerU, 0.5, centerU, 0.5, sigmaU, amplitudeMeters);
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public clearFloodHeatmap(): void {
    this.applyTerrainBrush(6, 0, 0, 0, 0, 0, 0);
    this.syncThreeTextures();
    this.renderer.resetState();
  }

  public sampleBuoys(uvs: Array<{ u: number; v: number }>): BuoySample[] {
    const count = Math.min(8, uvs.length);
    if (count === 0) return [];
    const flat = new Float32Array(16);
    for (let i = 0; i < 8; i++) {
      const src = uvs[Math.min(i, count - 1)];
      flat[i * 2 + 0] = src.u;
      flat[i * 2 + 1] = src.v;
    }

    this.runQuadPass(this.buoyFbo, 8, 1, this.progBuoy, (gl, p) => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.waterPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uWater"), 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.terrainPP.read);
      gl.uniform1i(gl.getUniformLocation(p, "uTerrain"), 1);
      gl.uniform2fv(gl.getUniformLocation(p, "uBuoyUVs"), flat);
    });

    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.buoyFbo);
    gl.readPixels(0, 0, 8, 1, gl.RGBA, gl.FLOAT, this.buoyReadBuffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.renderer.resetState();

    const out: BuoySample[] = [];
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      out.push({
        eta: this.buoyReadBuffer[o + 0],
        h: this.buoyReadBuffer[o + 1],
        b: this.buoyReadBuffer[o + 2],
        speed: this.buoyReadBuffer[o + 3]
      });
    }
    return out;
  }

  /**
   * Full GPU state inspection for headless verification (checks NaN/Inf, erosion, seawall integrity, flood depth)
   */
  public readDiagnostics(): {
    nanCount: number;
    maxWaterDepth: number;
    maxSpeed: number;
    maxFloodDepth: number;
    floodedCells: number;
    maxErosionDepth: number;
    maxSeawallErosion: number;
    seawallCells: number;
  } {
    const gl = this.gl;
    const total = this.size * this.size;
    const wBuf = new Float32Array(total * 4);
    const tBuf = new Float32Array(total * 4);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.waterPP.fboRead);
    gl.readPixels(0, 0, this.size, this.size, gl.RGBA, gl.FLOAT, wBuf);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.terrainPP.fboRead);
    gl.readPixels(0, 0, this.size, this.size, gl.RGBA, gl.FLOAT, tBuf);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.renderer.resetState();

    let nanCount = 0;
    let maxWaterDepth = 0;
    let maxSpeed = 0;
    let maxFloodDepth = 0;
    let floodedCells = 0;
    let maxErosionDepth = 0;
    let maxSeawallErosion = 0;
    let seawallCells = 0;

    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const h = wBuf[o + 0];
      const qx = wBuf[o + 1];
      const qy = wBuf[o + 2];
      const sed = wBuf[o + 3];
      const b = tBuf[o + 0];
      const concrete = tBuf[o + 1];
      const b0 = tBuf[o + 2];
      const mFlood = tBuf[o + 3];

      if (
        !Number.isFinite(h) ||
        !Number.isFinite(qx) ||
        !Number.isFinite(qy) ||
        !Number.isFinite(sed) ||
        !Number.isFinite(b) ||
        !Number.isFinite(mFlood)
      ) {
        nanCount++;
        continue;
      }

      if (h > maxWaterDepth) maxWaterDepth = h;
      if (h > 0.08) {
        const spd = Math.hypot(qx, qy) / h;
        if (spd > maxSpeed) maxSpeed = spd;
      }
      if (mFlood > 0.1) {
        floodedCells++;
        if (mFlood > maxFloodDepth) maxFloodDepth = mFlood;
      }
      const erosion = b0 - b;
      if (concrete > 0.5) {
        seawallCells++;
        if (Math.abs(erosion) > maxSeawallErosion) maxSeawallErosion = Math.abs(erosion);
      } else {
        if (erosion > maxErosionDepth) maxErosionDepth = erosion;
      }
    }

    return {
      nanCount,
      maxWaterDepth,
      maxSpeed,
      maxFloodDepth,
      floodedCells,
      maxErosionDepth,
      maxSeawallErosion,
      seawallCells
    };
  }
}
