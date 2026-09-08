import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const projectDirectory = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), "ai-platform-openapi-"));
const generatedFile = path.join(projectDirectory, "generated/api/schema.d.ts");
const temporaryFile = path.join(temporaryDirectory, "schema.d.ts");
const cli = path.join(projectDirectory, "node_modules/openapi-typescript/bin/cli.js");
const specification = path.resolve(projectDirectory, "../../packages/contracts/openapi/openapi.yaml");

try {
  execFileSync(process.execPath, [cli, specification, "--output", temporaryFile], { stdio: "inherit" });
  if (readFileSync(generatedFile, "utf8") !== readFileSync(temporaryFile, "utf8")) {
    console.error("Generated API types are stale. Run `npm run api:generate`.");
    process.exitCode = 1;
  }
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

