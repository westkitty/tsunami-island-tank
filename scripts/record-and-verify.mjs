import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const artifactsDir = path.join(rootDir, "artifacts");
fs.mkdirSync(artifactsDir, { recursive: true });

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

  const mp4Path = path.join(artifactsDir, "tsunami-island-tank-impact.mp4");
  const shotRefraction = path.join(artifactsDir, "01-wave-refraction.png");
  const shotHeatmap = path.join(artifactsDir, "02-inundation-heatmap.png");
  const shotMobile = path.join(artifactsDir, "03-mobile-portrait.png");

  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[desktop] ${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      pageErrors.push(`[desktop] ${String(err)}`);
    });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(window.__TSUNAMI_TANK__), { timeout: 15000 });

    const IN_FPS = 12;
    const TOTAL_FRAMES = 540; // 540 / 12 = 45.00 seconds exact

    const ffmpeg = spawn("ffmpeg", [
      "-y",
      "-f", "image2pipe",
      "-vcodec", "mjpeg",
      "-r", String(IN_FPS),
      "-i", "-",
      "-r", "24",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      "-crf", "20",
      mp4Path
    ], { stdio: ["pipe", "ignore", "pipe"] });

    let ffmpegStderr = "";
    ffmpeg.stderr.on("data", (d) => { ffmpegStderr += d.toString(); });

    await page.evaluate(() => {
      const api = window.__TSUNAMI_TANK__;
      api.setPaused(true);
      api.setManualRender(true);
      api.loadPreset("volcanic-atoll");
      api.setHeatmap(false);
      api.setGaugeVisible(true);
      api.setCamera([-38, 36, 46], [2, -1, 0]);
      api.syncBuoysAndGauge();
      api.renderOnce(0);
    });

    for (let f = 0; f < TOTAL_FRAMES; f++) {
      await page.evaluate((frame) => {
        const api = window.__TSUNAMI_TANK__;
        const smooth = (x) => {
          const c = Math.max(0, Math.min(1, x));
          return c * c * (3 - 2 * c);
        };

        // Act 1 (0s-19s, frames 0..227): Volcanic Atoll fault rupture & island refraction
        if (frame === 14) {
          api.triggerFault(0.14, 0.14, 0.18, 0.86, 6.4);
        }
        if (frame < 228) {
          const t = smooth(frame / 228);
          api.setCamera([-38 + 46 * t, 36 + 5 * Math.sin(t * Math.PI), 46 - 8 * t], [3, -1, 0]);
        }

        // Act 2 (19s-33s, frames 228..395): Harbor Breakwater surge, sand spit scour vs concrete seawall
        if (frame === 228) {
          api.loadPreset("harbor-breakwater");
          api.setHeatmap(false);
          api.setCamera([-36, 35, 44], [4, -1, 0]);
        }
        if (frame === 240) {
          api.triggerFault(0.14, 0.14, 0.16, 0.86, 6.6);
        }
        if (frame === 336) {
          api.triggerMeteor(0.28, 0.52, 8.2);
        }
        if (frame >= 228 && frame < 396) {
          const t = smooth((frame - 228) / 168);
          api.setCamera([-36 + 32 * t, 35 + 4 * t, 44 - 6 * t], [5, -1, 0]);
        }

        // Act 3 (33s-45s, frames 396..539): Max Flood Depth Inundation Heatmap reveal
        if (frame === 396) {
          api.setHeatmap(true);
        }
        if (frame >= 396) {
          const t = smooth((frame - 396) / 144);
          api.setCamera([-4 - 18 * t, 39 + 11 * t, 38 - 6 * t], [6, -1, 0]);
        }

        // 0.72 s physical time per frame -> ~160 s of tsunami refraction per act
        api.step(0.72, 6);
        if (frame % 2 === 0) api.syncBuoysAndGauge();
        api.renderOnce(frame / 12);
      }, f);

      // Capture crisp PNG screenshots at peak visual moments
      if (f === 168) {
        await page.screenshot({ path: shotRefraction, type: "png" });
      }
      if (f === 468) {
        await page.screenshot({ path: shotHeatmap, type: "png" });
      }

      const jpg = await page.screenshot({ type: "jpeg", quality: 90 });
      if (!ffmpeg.stdin.write(jpg)) {
        await new Promise((r) => ffmpeg.stdin.once("drain", r));
      }

      if (f > 0 && f % 108 === 0) {
        console.log(`Recorded frame ${f}/${TOTAL_FRAMES} (${Math.round((f / TOTAL_FRAMES) * 100)}%)`);
      }
    }

    ffmpeg.stdin.end();
    const exitCode = await new Promise((resolve) => ffmpeg.on("close", resolve));
    if (exitCode !== 0) {
      throw new Error(`ffmpeg exited with code ${exitCode}: ${ffmpegStderr.slice(-600)}`);
    }

    const desktopDiag = await page.evaluate(() => window.__TSUNAMI_TANK__.readDiagnostics());
    await page.close();

    // 2. Mobile portrait 390x844 verification & screenshot
    const mobilePage = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true
    });
    mobilePage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[mobile] ${msg.text()}`);
    });
    mobilePage.on("pageerror", (err) => {
      pageErrors.push(`[mobile] ${String(err)}`);
    });

    await mobilePage.goto(url, { waitUntil: "networkidle" });
    await mobilePage.waitForFunction(() => Boolean(window.__TSUNAMI_TANK__), { timeout: 15000 });
    await mobilePage.evaluate(() => {
      const api = window.__TSUNAMI_TANK__;
      api.setPaused(true);
      api.setManualRender(true);
      api.loadPreset("volcanic-atoll");
      api.setGaugeVisible(true);
      api.setCamera([-34, 48, 56], [2, -1, 0]);
      api.triggerFault(0.14, 0.14, 0.18, 0.86, 6.4);
      for (let i = 0; i < 85; i++) {
        api.step(1.1, 6);
        if (i % 2 === 0) api.syncBuoysAndGauge();
      }
      api.renderOnce(12.0);
    });
    await mobilePage.screenshot({ path: shotMobile, type: "png" });
    await mobilePage.close();

    console.log("RECORDING COMPLETE:", {
      mp4Path,
      shotRefraction,
      shotHeatmap,
      shotMobile,
      desktopNanCount: desktopDiag.nanCount,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length
    });

    if (consoleErrors.length || pageErrors.length || desktopDiag.nanCount !== 0) {
      console.error("Console errors:", consoleErrors);
      console.error("Page errors:", pageErrors);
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
