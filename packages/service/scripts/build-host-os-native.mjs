/**
 * Compile ABI-stable N-API addon `host_os_native.node` into `dist/host/`.
 * Works with system cc/clang on Linux/macOS and MSVC/clang-cl on Windows.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const src = join(packageRoot, "native", "host_os_native.c");
const outDir = join(packageRoot, "dist", "host");
const outFile = join(outDir, "host_os_native.node");

if (!existsSync(src)) {
  throw new Error(`Missing native source: ${src}`);
}

mkdirSync(outDir, { recursive: true });

function compileUnix() {
  const compiler =
    process.env.CC?.trim() ||
    (process.platform === "darwin" ? "clang" : "cc");
  const args = ["-shared", "-fPIC", "-O2"];
  if (process.platform === "darwin") {
    args.push("-undefined", "dynamic_lookup");
  }
  args.push(src, "-o", outFile);
  execFileSync(compiler, args, { stdio: "inherit" });
}

function compileWindows() {
  const objFile = join(outDir, "host_os_native.obj");
  try {
    execFileSync(
      "cl.exe",
      ["/nologo", "/LD", "/MD", "/O2", src, `/Fo:${objFile}`, `/Fe:${outFile}`],
      { stdio: "inherit" },
    );
  } catch {
    const compiler = process.env.CC?.trim() || "clang";
    execFileSync(compiler, ["-shared", "-O2", src, "-o", outFile], {
      stdio: "inherit",
    });
  } finally {
    if (existsSync(objFile)) {
      unlinkSync(objFile);
    }
  }
}

if (process.platform === "win32") {
  compileWindows();
} else {
  compileUnix();
}

if (!existsSync(outFile)) {
  throw new Error(`Failed to build ${outFile}`);
}

console.log(`[build-host-os-native] built ${outFile}`);
