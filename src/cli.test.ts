import { afterEach, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = join(import.meta.dir, "cli.ts");
const temporaryDirs: string[] = [];
afterEach(async () => {
  for (const dir of temporaryDirs.splice(0)) {
    const target = await realpath(dir);
    expect(target.startsWith(join(await realpath(tmpdir()), "skillcheck-test-"))).toBe(true);
    await rm(target, { recursive: true });
  }
});

async function fixture(options: {
  mode?: string;
  timeout?: number;
  graders?: boolean;
  tools?: string[];
  maxTokens?: number;
  regression?: Record<string, unknown>;
} = {}) {
  const root = await mkdtemp(join(tmpdir(), "skillcheck-test-"));
  temporaryDirs.push(root);
  const bin = join(root, "bin");
  const skill = join(root, "demo");
  await mkdir(bin);
  await mkdir(join(skill, "evals", "tasks"), { recursive: true });
  await writeFile(join(skill, "SKILL.md"), "---\nname: demo\ndescription: Use when testing.\n---\nUNIQUE_SKILL\n");
  const evalPath = join(skill, "evals", "eval.yaml");
  await writeFile(evalPath, Bun.YAML.stringify({
    name: "demo-eval", skill: "demo",
    config: {
      model: "test/pi", trials_per_task: 2, timeout_seconds: options.timeout ?? 3,
      ...(options.tools ? { tools: options.tools } : {}),
    },
    ...(options.regression !== undefined ? { regression: options.regression } : {}),
    tasks: ["tasks/*.yaml"],
    graders: options.graders === false ? [] : [
      { name: "self-report", type: "self-report", config: { require_all_phases_ok: true } },
      { name: "rubric", type: "llm", config: { rubric: "Return DELIVERABLE.", model: "test/judge" } },
    ],
  }));
  await writeFile(join(skill, "evals", "tasks", "scenario.yaml"), Bun.YAML.stringify({
    id: "scenario", name: "Scenario", inputs: { prompt: "SCENARIO_INPUT" },
    expected: {
      require_self_report: options.graders !== false,
      ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
    },
  }));
  const output = "DELIVERABLE\n## Self-report\n### Phase trace\n- Understanding: OK\n- Planning: OK\n- Execution: OK\n- Formatting: OK\n### Unclear points\n(none)\n### Discretionary fill-ins\n(none)\n### Retries\n0\n";
  const judgeOutput = "PASS: yes\nSCORE: 100\nREASON: checked";
  const judgeFailOutput = "PASS: no\nSCORE: 0\nREASON: missing skill deliverable";
  const execUsage = { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 150, cost: { total: 0.0015 } };
  const judgeUsage = { input: 20, output: 10, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 30, cost: { total: 0.0003 } };
  await writeFile(join(bin, "pi"), `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
const prompt = await Bun.stdin.text();
appendFileSync(process.env.CALLS, JSON.stringify({ args, prompt }) + "\\n");
const mode = process.env.FAKE_PI_MODE;
if (mode === "fail") { console.error("PI_FAILURE"); process.exit(7); }
if (mode === "hang") { setInterval(() => {}, 1000); await new Promise(() => {}); }
if (mode === "bad-json") { console.log("NOT_JSON"); process.exit(0); }
const judge = prompt.includes("## evaluated output");
if (!judge && mode === "baseline-fail" && !args.includes("--skill")) { console.error("BASELINE_FAILURE"); process.exit(9); }
if (judge && mode === "judge-fail") { console.error("JUDGE_FAILURE"); process.exit(8); }
const skillPath = args.includes("--skill") ? args[args.indexOf("--skill") + 1] : "";
if (!judge && mode === "no-skill-read-multi") {
  // Turn 1 emits a non-skill tool call and would stall on turn 2 if not killed.
  const turn1 = { role: "assistant", content: [{ type: "toolCall", name: "read", arguments: { path: "other.md" } }], usage: ${JSON.stringify(execUsage)}, stopReason: "toolUse" };
  console.log(JSON.stringify({ type: "message_end", message: turn1 }));
  await Bun.sleep(5000);
  process.exit(0);
}
if (!judge && mode === "over-tokens") {
  if (skillPath) {
    console.log(JSON.stringify({ type: "tool_execution_start", toolCallId: "call_1", toolName: "read", args: { path: skillPath } }));
  }
  const bigUsage = { input: 120, output: 80, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 200, cost: { total: 0.002 } };
  const turn1 = { role: "assistant", content: [{ type: "text", text: "PARTIAL" }], usage: bigUsage, stopReason: "toolUse" };
  console.log(JSON.stringify({ type: "message_end", message: turn1 }));
  await Bun.sleep(5000);
  process.exit(0);
}
if (skillPath && mode !== "no-skill-read") {
  console.log(JSON.stringify({ type: "tool_execution_start", toolCallId: "call_1", toolName: "read", args: { path: skillPath } }));
}
const isBaselineExec = !judge && !skillPath;
const text = judge
  ? (mode === "regression-gain" && prompt.includes("BASELINE_WEAK") ? ${JSON.stringify(judgeFailOutput)} : ${JSON.stringify(judgeOutput)})
  : (mode === "regression-gain" && isBaselineExec ? "BASELINE_WEAK\\n" + ${JSON.stringify(output)} : ${JSON.stringify(output)});
const usage = judge
  ? ${JSON.stringify(judgeUsage)}
  : (mode === "regression-tie-more-tokens" && skillPath
      ? { input: 200, output: 100, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 300, cost: { total: 0.003 } }
      : mode === "regression-gain" && skillPath
        ? { input: 250, output: 100, cacheRead: 0, cacheWrite: 0, reasoning: 0, totalTokens: 350, cost: { total: 0.0035 } }
        : ${JSON.stringify(execUsage)});
const message = { role: "assistant", content: [{ type: "text", text }], usage, stopReason: "stop" };
console.log(JSON.stringify({ type: "message_start", message: { ...message, content: [] } }));
console.log(JSON.stringify({ type: "message_end", message }));
console.log(JSON.stringify({ type: "agent_end", messages: [message] }));
`);
  await writeFile(join(bin, "claude"), "#!/bin/sh\necho 'Claude must not run' >&2\nexit 97\n");
  await chmod(join(bin, "pi"), 0o755);
  await chmod(join(bin, "claude"), 0o755);
  const callsPath = join(root, "calls.jsonl");
  const run = async (args: string[], cwd = root) => {
    const child = Bun.spawn([process.execPath, cli, ...args], {
      cwd, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CALLS: callsPath, FAKE_PI_MODE: options.mode ?? "pass" },
      stdout: "pipe", stderr: "pipe", timeout: 10000,
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return { stdout, stderr, code };
  };
  return { root, skill, evalPath, callsPath, run };
}

test("Bun CLI uses isolated pi for execution and judging, preserves trials and baseline artifacts", async () => {
  const f = await fixture();
  const result = await f.run([f.evalPath, "--baseline"]);
  expect(result.code, result.stderr + result.stdout).toBe(0);
  const calls = (await readFile(f.callsPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  expect(calls).toHaveLength(8);
  for (const call of calls) {
    for (const flag of ["--print", "--mode", "json", "--no-session", "--no-mcp", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--system-prompt"]) {
      expect(call.args).toContain(flag);
    }
    expect(call.args).not.toContain("--output-format");
    expect(call.args).not.toContain("--disable-slash-commands");
    expect(call.args[call.args.indexOf("--model") + 1]).toBe(call.prompt.includes("## evaluated output") ? "test/judge" : "test/pi");
  }
  const executions = calls.filter(call => !call.prompt.includes("## evaluated output"));
  // The skill is registered as a pi skill and advertised in the system prompt.
  // The executor decides whether to read it; the body never enters the user prompt.
  const skilled = executions.filter(call => call.args.includes("--skill"));
  expect(skilled).toHaveLength(2);
  for (const call of skilled) {
    expect(call.args[call.args.indexOf("--skill") + 1]).toBe(join(f.skill, "SKILL.md"));
    expect(call.args[call.args.indexOf("--tools") + 1]).toBe("read");
    expect(call.args[call.args.indexOf("--system-prompt") + 1]).toContain("<available_skills>");
    expect(call.args[call.args.indexOf("--system-prompt") + 1]).toContain("<location>" + join(f.skill, "SKILL.md") + "</location>");
    expect(call.prompt).not.toContain("/skill:");
    expect(call.prompt).not.toContain("UNIQUE_SKILL");
  }
  const baselines = executions.filter(call => !call.args.includes("--skill"));
  expect(baselines).toHaveLength(2);
  expect(baselines.every(call => !call.prompt.includes("/skill:"))).toBe(true);
  expect(baselines.every(call => !call.args[call.args.indexOf("--system-prompt") + 1].includes("<available_skills>"))).toBe(true);
  expect(executions.every(call => call.prompt.includes("SCENARIO_INPUT"))).toBe(true);
  const judgments = calls.filter(call => call.prompt.includes("## evaluated output"));
  for (const call of judgments) {
    expect(call.args).not.toContain("--skill");
    expect(call.prompt).toContain("SCENARIO_INPUT");
    expect(call.prompt).not.toContain("UNIQUE_SKILL");
  }
  const iteration = join(f.root, ".results", "demo", "iteration-1");
  const benchmark = JSON.parse(await readFile(join(iteration, "benchmark.json"), "utf8"));
  expect(benchmark.run_summary.with_skill.pass_rate.mean).toBe(1);
  expect(benchmark.run_summary.without_skill.pass_rate.mean).toBe(1);
  expect(benchmark.run_summary.with_skill.token_usage.total_tokens).toBe(300);
  expect(benchmark.run_summary.with_skill.token_usage.input).toBe(200);
  expect(benchmark.run_summary.with_skill.token_usage.output).toBe(100);
  expect(benchmark.skill_invocation).toEqual({ trials: 2, invoked: 2, rate: 1 });
  expect(result.stdout).toContain("TOKENS: executor total=300");
  expect(result.stdout).toMatch(/Skill fired:\s+2\/2 trial\(s\)/);
  for (const config of ["with_skill", "without_skill"]) {
    expect(await readdir(join(iteration, "scenario", config))).toEqual(expect.arrayContaining(["output-trial-1.txt", "output-trial-2.txt", "timing.json", "grading.json"]));
    const timing = JSON.parse(await readFile(join(iteration, "scenario", config, "timing.json"), "utf8"));
    expect(timing.token_usage.total_tokens).toBe(300);
    expect(timing.trials[0].token_usage.total_tokens).toBe(150);
    expect(timing.skill_invoked).toEqual(
      config === "with_skill" ? { trials: 2, invoked: 2, rate: 1 } : { trials: 2, invoked: 0, rate: 0 },
    );
    const grading = JSON.parse(await readFile(join(iteration, "scenario", config, "grading.json"), "utf8"));
    expect(grading.judge_token_usage.total_tokens).toBe(60);
  }
  const noMatch = await f.run([f.evalPath, "--task", "missing"]);
  expect(noMatch.code).toBe(2);
}, 15000);

test("a trial kills pi immediately when turn 1 finishes without loading the skill", async () => {
  const f = await fixture({ mode: "no-skill-read-multi", timeout: 10 });
  const start = performance.now();
  const result = await f.run([f.evalPath]);
  expect(performance.now() - start).toBeLessThan(3000);
  expect(result.code, result.stderr + result.stdout).toBe(1);
  expect(result.stdout).toContain("NOT fired");
  expect(result.stdout).toContain("_skill_not_fired");
  expect(result.stdout).toMatch(/Skill fired:\s+0\/2 trial\(s\)/);
  // Graders (including LLM judge) must be skipped when turn 1 did not fire.
  const calls = (await readFile(f.callsPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  expect(calls.filter(call => call.prompt.includes("## evaluated output"))).toHaveLength(0);
  const iteration = join(f.root, ".results", "demo", "iteration-1");
  const timing = JSON.parse(await readFile(join(iteration, "scenario", "with_skill", "timing.json"), "utf8"));
  expect(timing.skill_invoked).toEqual({ trials: 2, invoked: 0, rate: 0 });
  expect(timing.token_usage.total_tokens).toBe(300);
  const benchmark = JSON.parse(await readFile(join(iteration, "benchmark.json"), "utf8"));
  expect(benchmark.skill_invocation.rate).toBe(0);
  expect(benchmark.run_summary.with_skill.pass_rate.mean).toBe(0);
});

test("expected.max_tokens kills pi at the turn boundary and skips graders", async () => {
  const f = await fixture({ mode: "over-tokens", maxTokens: 180, timeout: 10 });
  const start = performance.now();
  const result = await f.run([f.evalPath]);
  expect(performance.now() - start).toBeLessThan(3000);
  expect(result.code, result.stderr + result.stdout).toBe(1);
  expect(result.stdout).toContain("_token_limit");
  expect(result.stdout).toContain("used 200 > limit 180");
  const calls = (await readFile(f.callsPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  expect(calls.filter(call => call.prompt.includes("## evaluated output"))).toHaveLength(0);
  const timing = JSON.parse(await readFile(join(f.root, ".results", "demo", "iteration-1", "scenario", "with_skill", "timing.json"), "utf8"));
  expect(timing.token_usage.total_tokens).toBe(400);
  const invalid = await fixture({ maxTokens: 0 });
  const invalidResult = await invalid.run([invalid.evalPath]);
  expect(invalidResult.code).not.toBe(0);
  expect(invalidResult.stderr + invalidResult.stdout).toContain("expected.max_tokens must be a positive integer");
});

test("eval regression config runs baseline, enforces efficiency gate, and respects --no-regression", async () => {
  // Tie on pass_rate with higher tokens fails the regression gate.
  const tied = await fixture({ mode: "regression-tie-more-tokens", regression: { min_pass_rate_delta: 0 } });
  const tiedResult = await tied.run([tied.evalPath]);
  expect(tiedResult.code, tiedResult.stderr + tiedResult.stdout).toBe(1);
  expect(tiedResult.stdout).toContain("Regression:                     FAIL");
  const tiedBench = JSON.parse(await readFile(join(tied.root, ".results", "demo", "iteration-1", "benchmark.json"), "utf8"));
  expect(tiedBench.regression.pass).toBe(false);
  expect(tiedBench.regression.metrics.pass_rate_delta).toBe(0);
  expect(tiedBench.regression.metrics.token_delta).toBe(300);

  // --no-regression skips both baseline execution and the regression gate.
  const skipped = await tied.run([tied.evalPath, "--no-regression"]);
  expect(skipped.code, skipped.stderr + skipped.stdout).toBe(0);
  const skippedBench = JSON.parse(await readFile(join(tied.root, ".results", "demo", "iteration-2", "benchmark.json"), "utf8"));
  expect(skippedBench.regression).toBeUndefined();
  expect(skippedBench.run_summary.without_skill).toBeUndefined();

  // Pass-rate gain passes unless max_token_ratio is exceeded.
  const gain = await fixture({ mode: "regression-gain", regression: { min_pass_rate_delta: 0, max_token_ratio: 3 } });
  const gainResult = await gain.run([gain.evalPath]);
  expect(gainResult.code, gainResult.stderr + gainResult.stdout).toBe(0);
  expect(gainResult.stdout).toContain("Regression:                     PASS");
  const gainBench = JSON.parse(await readFile(join(gain.root, ".results", "demo", "iteration-1", "benchmark.json"), "utf8"));
  expect(gainBench.regression.pass).toBe(true);
  expect(gainBench.regression.metrics.pass_rate_delta).toBeGreaterThan(0);

  const strictRatio = await fixture({ mode: "regression-gain", regression: { max_token_ratio: 1.5 } });
  const strictResult = await strictRatio.run([strictRatio.evalPath]);
  expect(strictResult.code, strictResult.stderr + strictResult.stdout).toBe(1);
  expect(strictResult.stdout).toContain("max_token_ratio");
});

test("config.tools reaches the executor only; the judge and system prompt stay tool-free", async () => {
  const f = await fixture({ tools: ["read", "bash"] });
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stderr + result.stdout).toBe(0);
  const calls = (await readFile(f.callsPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const executions = calls.filter(call => !call.prompt.includes("## evaluated output"));
  const judgments = calls.filter(call => call.prompt.includes("## evaluated output"));
  expect(executions).toHaveLength(2);
  expect(judgments).toHaveLength(2);
  for (const call of executions) {
    expect(call.args).toContain("--tools");
    expect(call.args[call.args.indexOf("--tools") + 1]).toBe("read,bash");
    expect(call.args).not.toContain("--no-tools");
    expect(call.args[call.args.indexOf("--system-prompt") + 1]).toContain("allowlisted tool set");
  }
  for (const call of judgments) {
    expect(call.args).toContain("--no-tools");
    expect(call.args).not.toContain("--tools");
    expect(call.args[call.args.indexOf("--system-prompt") + 1]).toContain("blank-slate executor");
  }
});

test("invalid config.tools is rejected before pi runs", async () => {
  const f = await fixture({ tools: ["bash --evil", "-write"] });
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stdout + result.stderr).not.toBe(0);
  expect(result.stderr + result.stdout).toContain("config.tools must be an array");
});

test("a skill pi would not load fails before any model call", async () => {
  const f = await fixture();
  await writeFile(join(f.skill, "SKILL.md"), "---\nname: demo\n---\nUNIQUE_SKILL\n");
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stdout + result.stderr).not.toBe(0);
  expect(result.stderr + result.stdout).toContain("frontmatter description");
  expect(await Bun.file(f.callsPath).exists()).toBe(false);
});

test("pi failures cannot pass an eval without explicit graders", async () => {
  const f = await fixture({ mode: "fail", graders: false });
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(result.stdout).toContain("PI_FAILURE");
  expect(result.stdout).toContain("pi exit 7");
});

test("a malformed pi JSON stream fails instead of yielding an empty output", async () => {
  const f = await fixture({ mode: "bad-json", graders: false });
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(result.stdout).toContain("non-JSON line");
});

test("pi is killed at timeout and produces a failed evaluation", async () => {
  const f = await fixture({ mode: "hang", timeout: 0.1, graders: false });
  const start = performance.now();
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(result.stdout).toContain("timed out");
  expect(performance.now() - start).toBeLessThan(5000);
});

test("LLM judge failures fail the CLI and are persisted", async () => {
  const f = await fixture({ mode: "judge-fail" });
  const result = await f.run([f.evalPath]);
  expect(result.code, result.stdout + result.stderr).toBe(1);
  expect(result.stdout).toContain("JUDGE_FAILURE");
});

test("audit validates real YAML and directory names and discovers root skills without APM", async () => {
  const f = await fixture();
  const good = await f.run(["audit"]);
  expect(good.code, good.stderr + good.stdout).toBe(0);
  expect(good.stdout).toContain("demo");
  await writeFile(join(f.skill, "SKILL.md"), "---\nname: other\ndescription: Use when testing.\n---\nBody\n");
  const mismatch = await f.run(["audit", f.skill, "--json"]);
  expect(mismatch.code).toBe(1);
  expect(mismatch.stdout).toContain("frontmatter-name-directory");
  await writeFile(join(f.skill, "SKILL.md"), "---\nname: demo\ndescription: invalid: YAML\n---\nBody\n");
  const malformed = await f.run(["audit", f.skill, "--json"]);
  expect(malformed.code).toBe(1);
  expect(malformed.stdout).toContain("invalid-frontmatter");
});

test("init scaffolds pi configuration and iterate persists and reloads its ledger", async () => {
  const f = await fixture();
  const initialized = await f.run(["init", "--force"], f.skill);
  expect(initialized.code, initialized.stderr).toBe(0);
  const template = await readFile(f.evalPath, "utf8");
  expect(template).not.toContain("claude");
  expect(template).not.toContain("executor:");
  // Restore the runnable fixture after inspecting the public init output.
  await writeFile(f.evalPath, Bun.YAML.stringify({ name: "demo-eval", skill: "demo", config: { model: "test/pi" }, tasks: ["tasks/scenario.yaml"] }));
  const iteration = await f.run(["iterate", f.evalPath, "--max", "2"]);
  expect(iteration.code, iteration.stdout + iteration.stderr).toBe(0);
  expect(iteration.stdout).toContain("CONVERGED");
  const ledgerPath = join(f.skill, "evals", "ledger.yaml");
  const ledger = Bun.YAML.parse(await readFile(ledgerPath, "utf8")) as { iterations: unknown[] };
  expect(ledger.iterations).toHaveLength(2);
  const resumed = await f.run(["iterate", f.evalPath, "--max", "1"]);
  expect(resumed.code, resumed.stderr).toBe(0);
  expect(resumed.stdout).toContain("resumed");
  const updated = Bun.YAML.parse(await readFile(ledgerPath, "utf8")) as { iterations: unknown[] };
  expect(updated.iterations).toHaveLength(3);
  await writeFile(ledgerPath, "invalid: [\n");
  const corrupted = await f.run(["iterate", f.evalPath, "--max", "1"]);
  expect(corrupted.code).not.toBe(0);
  expect(await readFile(ledgerPath, "utf8")).toBe("invalid: [\n");
}, 15000);

test("baseline and comparison commands propagate operational failures", async () => {
  const baseline = await fixture({ mode: "baseline-fail" });
  const baselineResult = await baseline.run([baseline.evalPath, "--baseline"]);
  expect(baselineResult.code).toBe(1);
  const f = await fixture({ mode: "judge-fail" });
  const comparison = await f.run(["compare", f.evalPath, "--models", "test/pi,test/other"]);
  expect(comparison.code).toBe(1);
  await mkdir(join(f.root, "candidate"));
  await writeFile(join(f.root, "candidate", "SKILL.md"), "CANDIDATE_SKILL");
  const variant = await f.run(["variant", f.evalPath, "--base", "demo", "--candidate", "candidate"]);
  expect(variant.code).toBe(1);
  expect(variant.stdout).not.toContain("Recommended:");
});

test("failed pi runs do not count as iteration convergence", async () => {
  const f = await fixture({ mode: "fail", graders: false });
  const result = await f.run(["iterate", f.evalPath, "--max", "2"]);
  expect(result.stdout).not.toContain("[CONVERGED]");
  expect(result.code).toBe(1);
});
