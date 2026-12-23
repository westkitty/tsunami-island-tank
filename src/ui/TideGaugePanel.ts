import { BuoyDef } from "../sim/constants";
import { BuoySample } from "../sim/ShallowWaterSim";

export interface BuoySeries {
  buoy: BuoyDef;
  values: number[]; // eta in meters
  peak: number;
  current: number;
}

const MAX_POINTS = 140;

export class TideGaugePanel {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private listEl: HTMLElement;
  private series: Map<number, BuoySeries> = new Map();

  constructor(canvas: HTMLCanvasElement, listEl: HTMLElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.listEl = listEl;
  }

  public reset(buoys: BuoyDef[]): void {
    this.series.clear();
    for (const b of buoys) {
      this.series.set(b.id, { buoy: b, values: [0], peak: 0, current: 0 });
    }
    this.renderLegend();
    this.draw();
  }

  public pushSamples(buoys: BuoyDef[], samples: BuoySample[]): void {
    const active = new Set(buoys.map((b) => b.id));
    for (const id of Array.from(this.series.keys())) {
      if (!active.has(id)) this.series.delete(id);
    }

    buoys.forEach((b, i) => {
      let s = this.series.get(b.id);
      if (!s) {
        s = { buoy: b, values: [], peak: 0, current: 0 };
        this.series.set(b.id, s);
      }
      const val = samples[i] ? samples[i].eta : 0;
      s.current = val;
      if (Math.abs(val) > Math.abs(s.peak)) s.peak = val;
      s.values.push(val);
      if (s.values.length > MAX_POINTS) s.values.shift();
    });

    this.renderLegend();
    this.draw();
  }

  public getHistory(): Array<{ id: number; label: string; peak: number; current: number; samples: number[] }> {
    return Array.from(this.series.values()).map((s) => ({
      id: s.buoy.id,
      label: s.buoy.label,
      peak: s.peak,
      current: s.current,
      samples: [...s.values]
    }));
  }

  private renderLegend(): void {
    const rows = Array.from(this.series.values())
      .map((s) => {
        const curStr = (s.current >= 0 ? "+" : "") + s.current.toFixed(2) + "m";
        const pkStr = (s.peak >= 0 ? "+" : "") + s.peak.toFixed(2) + "m";
        return `<div class="buoy-row">
          <span class="buoy-dot" style="background:${s.buoy.color}"></span>
          <span class="buoy-name">${s.buoy.label}</span>
          <span class="buoy-val">${curStr}</span>
          <span class="buoy-peak">max ${pkStr}</span>
        </div>`;
      })
      .join("");
    this.listEl.innerHTML = rows;
  }

  public draw(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || 260;
    const h = this.canvas.clientHeight || 110;
    if (this.canvas.width !== Math.floor(w * dpr) || this.canvas.height !== Math.floor(h * dpr)) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    // Compute dynamic vertical range (at least +-3m)
    let maxAbs = 3.0;
    for (const s of this.series.values()) {
      for (const v of s.values) {
        if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
      }
    }
    const yRange = Math.ceil(maxAbs * 1.15);

    const padL = 32;
    const padR = 6;
    const padT = 8;
    const padB = 8;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const midY = padT + plotH * 0.5;

    // Grid lines
    ctx.strokeStyle = "rgba(148, 163, 184, 0.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT);
    ctx.lineTo(w - padR, padT);
    ctx.moveTo(padL, h - padB);
    ctx.lineTo(w - padR, h - padB);
    ctx.stroke();

    // Sea-level 0m dashed line
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(w - padR, midY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Y-axis labels
    ctx.fillStyle = "rgba(203, 213, 225, 0.8)";
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("+" + yRange + "m", padL - 4, padT + 2);
    ctx.fillText("0m", padL - 4, midY);
    ctx.fillText("-" + yRange + "m", padL - 4, h - padB - 2);

    // Wave-height curves
    for (const s of this.series.values()) {
      if (s.values.length < 2) continue;
      ctx.strokeStyle = s.buoy.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      const count = s.values.length;
      for (let i = 0; i < count; i++) {
        const x = padL + (i / (MAX_POINTS - 1)) * plotW;
        const y = midY - (s.values[i] / yRange) * (plotH * 0.5);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.restore();
  }
}
