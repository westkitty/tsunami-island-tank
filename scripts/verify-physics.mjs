import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const docsReportPath = path.join(rootDir, "docs", "WAVE_SPEED_VERIFICATION.md");
const artifactsReportPath = path.join(rootDir, "artifacts", "wave-speed-verification.md");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json"
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || "/").split("?")[0];
      let rel = reqUrl.replace(/^\/tsunami-island-tank\/?/, "");
      if (!rel || rel === "/") rel = "index.html";
      const filePath = path.join(distDir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/tsunami-island-tank/` });
    });
  });
}

function quadraticPeakTime(times, vals) {
  let bestIdx = 0;
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] > vals[bestIdx]) bestIdx = i;
  }
  if (bestIdx <= 0 || bestIdx >= vals.length - 1) return { t: times[bestIdx], peak: vals[bestIdx] };
  const y0 = vals[bestIdx - 1];
  const y1 = vals[bestIdx];
  const y2 = vals[bestIdx + 1];
  const denom = y0 - 2 * y1 + y2;
  if (Math.abs(denom) < 1e-9) return { t: times[bestIdx], peak: y1 };
  const delta = 0.5 * (y0 - y2) / denom;
  const dt = times[bestIdx + 1] - times[bestIdx];
  return { t: times[bestIdx] + delta * dt, peak: y1 };
}

async function main() {
  const { server, url } = await startStaticServer();
  const consoleErrors = [];
  const pageErrors = [];

  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist"
    ]
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(String(err));
    });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__TSUNAMI_TANK__), { timeout: 15000 });

    const constants = await page.evaluate(() => {
      window.__TSUNAMI_TANK__.setPaused(true);
      return window.__TSUNAMI_TANK__.getConstants();
    });

    const domainMeters = constants.gridSize * constants.dx;
    const probeA = { u: 0.35, v: 0.50 };
    const probeB = { u: 0.70, v: 0.50 };
    const distMeters = (probeB.u - probeA.u) * domainMeters;

    const testDepths = [10.0, 40.0];
    const waveResults = [];

    for (const depth of testDepths) {
      const cTheory = Math.sqrt(constants.gravity * depth);
      const maxSimTime = (distMeters / cTheory) * 1.9 + 30;

      const trace = await page.evaluate(
        ({ depthMeters, pA, pB, maxT }) => {
          const api = window.__TSUNAMI_TANK__;
          api.loadFlatBasin(depthMeters);
          api.triggerPlanarTestWave(0.20, 0.025, depthMeters * 0.015);
          const times = [];
          const etaA = [];
          const etaB = [];
          const dtStep = 0.5;
          while (api.getSimTime() < maxT) {
            api.step(dtStep, 8);
            const s = api.sampleBuoys([pA, pB]);
            times.push(api.getSimTime());
            etaA.push(s[0].eta);
            etaB.push(s[1].eta);
          }
          const diag = api.readDiagnostics();
          return { times, etaA, etaB, nanCount: diag.nanCount };
        },
        { depthMeters: depth, pA: probeA, pB: probeB, maxT: maxSimTime }
      );

      const peakA = quadraticPeakTime(trace.times, trace.etaA);
      const peakB = quadraticPeakTime(trace.times, trace.etaB);
      const travelTime = peakB.t - peakA.t;
      const cMeasured = distMeters / travelTime;
      const relErr = Math.abs(cMeasured - cTheory) / cTheory;

      waveResults.push({
        depth,
        cTheory,
        cMeasured,
        relErr,
        tA: peakA.t,
        tB: peakB.t,
        travelTime,
        peakA: peakA.peak,
        peakB: peakB.peak,
        nanCount: trace.nanCount,
        pass: relErr <= 0.05 && trace.nanCount === 0
      });
    }

    // Test 3: Stress stability, erosion vs non-erodible concrete seawall, flood heatmap, tide gauges
    const stress = await page.evaluate(() => {
      const api = window.__TSUNAMI_TANK__;
      api.loadPreset("harbor-breakwater");

      // Aggressive sculpting + all 3 wave triggers
      api.sculpt("raise", 0.45, 0.55, 0.045, 3.0);
      api.sculpt("lower", 0.42, 0.45, 0.045, 2.5);
      api.sculpt("seawall", 0.58, 0.34, 0.035, 3.0);

      api.triggerFault(0.15, 0.14, 0.17, 0.86, 6.2);
      api.triggerLandslide(0.30, 0.65, 0.40, 0.60, 4.5);
      api.triggerMeteor(0.26, 0.46, 8.0);

      let maxBuoyEta = 0;
      for (let i = 0; i < 120; i++) {
        api.step(1.0, 8);
        const samples = api.sampleBuoys();
        for (const s of samples) {
          if (Math.abs(s.eta) > maxBuoyEta) maxBuoyEta = Math.abs(s.eta);
        }
      }

      const diag = api.readDiagnostics();
      return { diag, maxBuoyEta, simTime: api.getSimTime() };
    });

    const allWavePass = waveResults.every((r) => r.pass);
    const stressPass =
      stress.diag.nanCount === 0 &&
      stress.diag.maxFloodDepth > 0.5 &&
      stress.diag.floodedCells > 50 &&
      stress.diag.maxErosionDepth > 0.15 &&
      stress.diag.maxSeawallErosion < 1e-4 &&
      stress.diag.seawallCells > 10 &&
      stress.maxBuoyEta > 0.5;
    const errorsPass = consoleErrors.length === 0 && pageErrors.length === 0;
    const overallPass = allWavePass && stressPass && errorsPass;

    const reportLines = [
      "# The Tsunami & Island Tank — Headless Wave-Speed & Physics Verification Report",
      "",
      `**Status:** ${overallPass ? "PASS" : "FAIL"}`,
      `**Date:** ${new Date().toISOString()}`,
      `**Solver:** WebGL2 Ping-Pong GPU Saint-Venant (Audusse Hydrostatic Reconstruction + Rusanov Flux)`,
      `**Grid:** ${constants.gridSize} × ${constants.gridSize} (${constants.dx} m/cell, domain ${domainMeters} m × ${domainMeters} m)`,
      `**Gravity:** g = ${constants.gravity} m/s² | **Texture Format:** ${constants.useFloat32 ? "RGBA32F (EXT_color_buffer_float)" : "RGBA16F"}`,
      `**Probe Separation:** Δx = ${distMeters.toFixed(1)} m (u = ${probeA.u} → u = ${probeB.u}, v = 0.50)`,
      "",
      "## 1. Shallow-Water Wave Speed Verification: `c = sqrt(g * h)`",
      "",
      "| Test Depth `h` (m) | Theoretical `c = sqrt(g·h)` (m/s) | Measured `c` (m/s) | Travel Time `Δt` (s) | Relative Error | NaN Cells | Result |",
      "|---:|---:|---:|---:|---:|---:|:---:|",
      ...waveResults.map(
        (r) =>
          `| ${r.depth.toFixed(1)} | ${r.cTheory.toFixed(3)} | ${r.cMeasured.toFixed(3)} | ${r.travelTime.toFixed(2)} (${r.tA.toFixed(2)}s → ${r.tB.toFixed(2)}s) | ${(r.relErr * 100).toFixed(2)}% | ${r.nanCount} | ${r.pass ? "PASS" : "FAIL"} |`
      ),
      "",
      "## 2. Numerical Stability, Erosion & Concrete Seawall Stress Test",
      "",
      "Tested on **Harbor Breakwater** preset with live terrain sculpting (Raise/Lower/Seawall) + Fault-Line Rupture + Submarine Landslide + Meteor Splash stepped for " +
        stress.simTime.toFixed(1) +
        " s:",
      "",
      `- **NaN / Inf Cells:** ${stress.diag.nanCount} (${stress.diag.nanCount === 0 ? "PASS" : "FAIL"})`,
      `- **Max Buoy Wave Height Recorded:** ${stress.maxBuoyEta.toFixed(2)} m (${stress.maxBuoyEta > 0.5 ? "PASS" : "FAIL"})`,
      `- **Max Flood Depth (Inundation Heatmap):** ${stress.diag.maxFloodDepth.toFixed(2)} m across ${stress.diag.floodedCells} flooded dry-land cells (${stress.diag.maxFloodDepth > 0.5 ? "PASS" : "FAIL"})`,
      `- **Erodible Sand Spit Scour Depth:** ${stress.diag.maxErosionDepth.toFixed(3)} m (${stress.diag.maxErosionDepth > 0.15 ? "PASS" : "FAIL"})`,
      `- **Concrete Seawall Erosion (across ${stress.diag.seawallCells} seawall cells):** ${stress.diag.maxSeawallErosion.toFixed(6)} m (${stress.diag.maxSeawallErosion < 1e-4 ? "PASS" : "FAIL"})`,
      `- **Console Errors:** ${consoleErrors.length} | **Uncaught Page Errors:** ${pageErrors.length}`,
      ""
    ];

    const reportMd = reportLines.join("\n");
    fs.writeFileSync(docsReportPath, reportMd, "utf8");
    fs.writeFileSync(artifactsReportPath, reportMd, "utf8");

    console.log(reportMd);
    if (!overallPass) {
      if (consoleErrors.length) console.error("Console errors:", consoleErrors);
      if (pageErrors.length) console.error("Page errors:", pageErrors);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
