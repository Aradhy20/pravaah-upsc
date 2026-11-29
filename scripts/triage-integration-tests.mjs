import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const files = fs
  .readdirSync("tests/integration")
  .filter((f) => f.endsWith(".test.mjs"))
  .sort();

console.log(`Found ${files.length} integration test files.\n`);

const results = [];

for (const file of files) {
  const filePath = path.join("tests/integration", file);
  console.log(`Running: ${file}...`);
  const start = Date.now();
  const res = spawnSync("npx", ["tsx", "--test", filePath], {
    env: {
      ...process.env,
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5433/pravaah_test",
      DIRECT_URL: "postgresql://postgres:postgres@localhost:5433/pravaah_test",
      APP_ENV: "test",
      NODE_ENV: "test",
      TEST_BASE_URL: "http://localhost:3000",
    },
    encoding: "utf-8",
    timeout: 30000,
  });

  const durationMs = Date.now() - start;
  const passed = res.status === 0;

  let failureSummary = "";
  if (!passed) {
    const lines = (res.stderr || res.stdout || "").split("\n");
    const errLines = lines.filter(
      (l) => l.includes("ERR_ASSERTION") || l.includes("Error:") || l.includes("✖")
    );
    failureSummary = errLines.slice(0, 3).join(" | ").trim() || lines.slice(-4).join(" | ").trim();
  }

  results.push({
    file,
    status: passed ? "PASS" : "FAIL",
    exitCode: res.status,
    durationMs,
    failureSummary,
    output: (res.stdout || "") + "\n" + (res.stderr || ""),
  });

  console.log(`  ${passed ? "✅ PASS" : "❌ FAIL"} (${durationMs}ms)`);
}

fs.writeFileSync("tests/integration_triage_results.json", JSON.stringify(results, null, 2));
console.log("\nDone! Results written to tests/integration_triage_results.json");
