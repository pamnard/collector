import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  closeDefaultSharpWorkerClient,
  createSharpWorkerClient,
  ImageDecodeError,
  isDeterministicImageDecodeError,
  isImageDecodeError,
  sanitizedSharpWorkerEnv,
  type SharpWorkerClient,
} from "./sharp-worker-client.js";

describe("sharp-worker-client (#1016)", () => {
  const dirs: string[] = [];
  const clients: SharpWorkerClient[] = [];

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.close()));
    await closeDefaultSharpWorkerClient();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "collector-sharp-worker-test-"));
    dirs.push(dir);
    return dir;
  }

  function makeClient(options?: Parameters<typeof createSharpWorkerClient>[0]) {
    const client = createSharpWorkerClient(options);
    clients.push(client);
    return client;
  }

  it("sanitizes AppImage and GTK module loader variables", () => {
    const cleaned = sanitizedSharpWorkerEnv({
      PATH: "/usr/bin",
      GIO_MODULE_DIR: "/tmp/.mount_Collector/usr/lib/gio/modules",
      GIO_EXTRA_MODULES: "/usr/lib/x86_64-linux-gnu/gio/modules",
      GDK_PIXBUF_MODULE_FILE: "/tmp/loaders.cache",
      GDK_PIXBUF_MODULEDIR: "/tmp/loaders",
      LD_LIBRARY_PATH:
        "/tmp/.mount_Collector123/usr/lib:/opt/custom/lib:/tmp/appimage_extracted_abc/lib",
    });

    expect(cleaned.GIO_MODULE_DIR).toBeUndefined();
    expect(cleaned.GIO_EXTRA_MODULES).toBeUndefined();
    expect(cleaned.GDK_PIXBUF_MODULE_FILE).toBeUndefined();
    expect(cleaned.GDK_PIXBUF_MODULEDIR).toBeUndefined();
    expect(cleaned.LD_LIBRARY_PATH).toBe("/opt/custom/lib");
    expect(cleaned.PATH).toBe("/usr/bin");
  });

  it("encodes valid PNG and SVG inputs and reads metadata", async () => {
    const dir = tempDir();
    const client = makeClient();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="#2563eb"/><text x="20" y="80" font-size="24" fill="#fff">SVG OK</text></svg>',
    );
    const svgPath = join(dir, "figure.svg");
    writeFileSync(svgPath, svg);

    const cover = await client.coverFromBuffer({
      data: new Uint8Array(svg),
      maxEdge: 480,
      quality: 85,
    });
    expect(cover.width).toBe(300);
    expect(cover.height).toBe(150);
    const coverMeta = await sharp(Buffer.from(cover.data)).metadata();
    expect(coverMeta.format).toBe("webp");

    const derived = await client.deriveWebp({
      sourcePath: svgPath,
      width: 128,
      quality: 85,
    });
    const derivedMeta = await sharp(derived).metadata();
    expect(derivedMeta.format).toBe("webp");
    expect(derivedMeta.width).toBe(128);

    const meta = await client.readMetadata(svgPath);
    expect(meta.format).toBe("svg");
    expect(meta.width).toBe(300);
    expect(meta.height).toBe(150);
  });

  it("rejects unsupported/corrupt formats with ImageDecodeError while keeping worker usable", async () => {
    const dir = tempDir();
    const client = makeClient();

    const bmpBytes = Buffer.from([
      0x42, 0x4d, 58, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0, 1, 0, 0,
      0, 1, 0, 0, 0, 1, 0, 24, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0,
    ]);
    const brokenSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><g>');
    const hugeSvg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="25000" height="25000"><rect width="25000" height="25000"/></svg>',
    );
    const badPath = join(dir, "corrupt.png");
    writeFileSync(badPath, "not-an-image");

    for (const payload of [bmpBytes, brokenSvg, hugeSvg]) {
      await expect(
        client.coverFromBuffer({
          data: new Uint8Array(payload),
          maxEdge: 480,
          quality: 85,
        }),
      ).rejects.toBeInstanceOf(ImageDecodeError);
    }

    await expect(
      client.deriveWebp({ sourcePath: badPath, width: 128, quality: 85 }),
    ).rejects.toBeInstanceOf(ImageDecodeError);
    await expect(client.readMetadata(badPath)).rejects.toBeInstanceOf(
      ImageDecodeError,
    );

    // Worker stays healthy for subsequent valid requests.
    const png = await sharp({
      create: {
        width: 40,
        height: 20,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .png()
      .toBuffer();
    const ok = await client.coverFromBuffer({
      data: new Uint8Array(png),
      maxEdge: 480,
      quality: 85,
    });
    expect(ok.width).toBe(40);
    expect(ok.height).toBe(20);
  });

  it("preserves ENOENT on missing source path instead of wrapping as ImageDecodeError", async () => {
    const client = makeClient();
    const missing = join(tmpdir(), "collector-missing-1016-source.png");

    let caught: unknown;
    try {
      await client.coverFromPath({
        sourcePath: missing,
        maxEdge: 480,
        quality: 85,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(isImageDecodeError(caught)).toBe(false);
    expect((caught as NodeJS.ErrnoException).code).toBe("ENOENT");
  });

  it("contains child worker crash (SIGKILL) and auto-respawns on next call", async () => {
    const dir = tempDir();
    const workerScript = join(dir, "crashy-sharp-worker.mjs");
    writeFileSync(
      workerScript,
      `
let crashedOnce = false;
process.on("message", (msg) => {
  if (msg.sourcePath && msg.sourcePath.includes("crash")) {
    process.kill(process.pid, "SIGKILL");
    return;
  }
  process.send({
    id: msg.id,
    ok: true,
    result: { format: "png", width: 64, height: 48 },
  });
});
`,
    );

    const client = makeClient({ workerPath: workerScript });

    let crashErr: unknown;
    try {
      await client.readMetadata("/vault/crash-me.svg");
    } catch (error) {
      crashErr = error;
    }
    expect(crashErr).toBeInstanceOf(ImageDecodeError);
    expect((crashErr as ImageDecodeError).reason).toBe("worker_crashed");

    // Next call transparently spawns a new child process and succeeds.
    const meta = await client.readMetadata("/vault/healthy.png");
    expect(meta).toEqual({ format: "png", width: 64, height: 48 });
  });

  it("kills hung decoder worker on timeout and recovers on next call", async () => {
    const dir = tempDir();
    const workerScript = join(dir, "hung-sharp-worker.mjs");
    writeFileSync(
      workerScript,
      `
process.on("message", (msg) => {
  if (msg.sourcePath && msg.sourcePath.includes("hang")) {
    setTimeout(() => {}, 60_000);
    return;
  }
  process.send({
    id: msg.id,
    ok: true,
    result: { format: "webp", width: 32, height: 32 },
  });
});
`,
    );

    const client = makeClient({ workerPath: workerScript, opTimeoutMs: 100 });

    let timeoutErr: unknown;
    try {
      await client.readMetadata("/vault/hang.svg");
    } catch (error) {
      timeoutErr = error;
    }
    expect(timeoutErr).toBeInstanceOf(ImageDecodeError);
    expect((timeoutErr as ImageDecodeError).reason).toBe("worker_timeout");

    const meta = await client.readMetadata("/vault/ok.webp");
    expect(meta).toEqual({ format: "webp", width: 32, height: 32 });
  });

  it("isolates concurrent healthy requests when another request times out or crashes (#1016)", async () => {
    const dir = tempDir();
    const workerScript = join(dir, "pool-isolation-worker.mjs");
    writeFileSync(
      workerScript,
      `
process.on("message", (msg) => {
  if (msg.sourcePath && msg.sourcePath.includes("hang")) {
    setTimeout(() => {}, 60_000);
    return;
  }
  if (msg.sourcePath && msg.sourcePath.includes("crash")) {
    process.kill(process.pid, "SIGKILL");
    return;
  }
  setTimeout(() => {
    process.send({
      id: msg.id,
      ok: true,
      result: { format: "png", width: 120, height: 80 },
    });
  }, 30);
});
`,
    );

    const client = makeClient({
      workerPath: workerScript,
      opTimeoutMs: 120,
      maxWorkers: 4,
    });

    const [hangRes, crashRes, ok1Res, ok2Res] = await Promise.allSettled([
      client.readMetadata("/vault/hang.svg"),
      client.readMetadata("/vault/crash.svg"),
      client.readMetadata("/vault/ok-1.png"),
      client.readMetadata("/vault/ok-2.png"),
    ]);

    expect(hangRes.status).toBe("rejected");
    expect((hangRes as PromiseRejectedResult).reason).toBeInstanceOf(
      ImageDecodeError,
    );
    expect(
      ((hangRes as PromiseRejectedResult).reason as ImageDecodeError).reason,
    ).toBe("worker_timeout");

    expect(crashRes.status).toBe("rejected");
    expect((crashRes as PromiseRejectedResult).reason).toBeInstanceOf(
      ImageDecodeError,
    );
    expect(
      ((crashRes as PromiseRejectedResult).reason as ImageDecodeError).reason,
    ).toBe("worker_crashed");

    expect(ok1Res).toEqual({
      status: "fulfilled",
      value: { format: "png", width: 120, height: 80 },
    });
    expect(ok2Res).toEqual({
      status: "fulfilled",
      value: { format: "png", width: 120, height: 80 },
    });
  });

  it("close() escalates to SIGKILL and resolves even when a worker ignores SIGTERM (#1016)", async () => {
    const dir = tempDir();
    const workerScript = join(dir, "sigterm-ignoring-worker.mjs");
    writeFileSync(
      workerScript,
      `
process.on("SIGTERM", () => {});
process.on("message", (msg) => {
  if (msg.sourcePath && msg.sourcePath.includes("stuck")) {
    setTimeout(() => {}, 60_000);
    return;
  }
  process.send({
    id: msg.id,
    ok: true,
    result: { format: "png", width: 10, height: 10 },
  });
});
`,
    );

    const client = makeClient({ workerPath: workerScript, opTimeoutMs: 60_000 });
    const stuckPromise = client.readMetadata("/vault/stuck.svg");
    const stuckAssertion = expect(stuckPromise).rejects.toThrow(/closed/i);
    // Give the child a moment to spawn and enter the message handler.
    await new Promise((r) => setTimeout(r, 80));

    const startedAt = Date.now();
    await client.close();
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(5_000);
    await stuckAssertion;
  });

  it("isDeterministicImageDecodeError distinguishes decode_failed from worker crashes/timeouts", () => {
    expect(
      isDeterministicImageDecodeError(
        new ImageDecodeError("bad format", { reason: "decode_failed" }),
      ),
    ).toBe(true);
    expect(
      isDeterministicImageDecodeError(
        new ImageDecodeError("crashed", { reason: "worker_crashed" }),
      ),
    ).toBe(false);
    expect(
      isDeterministicImageDecodeError(
        new ImageDecodeError("timeout", { reason: "worker_timeout" }),
      ),
    ).toBe(false);
    expect(isDeterministicImageDecodeError(new Error("other"))).toBe(false);
  });
});
