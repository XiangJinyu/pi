/**
 * Headless read-only agent with full process trace (thinking / tool calls / text).
 *
 * Why this exists: in the sandbox, `pi-test.sh -p` can't run (tsx IPC pipe is
 * blocked, and node can't DNS-resolve the router — only the HTTP proxy can).
 * And `-p` print mode only shows the final answer, not the process. This script
 * subscribes to the full agent event stream and prints thinking, tool calls
 * (with args), tool results, and streamed text — so you can watch what the model
 * actually does.
 *
 * Run:
 *   export ANTHROPIC_AUTH_TOKEN=...        # router token (referenced by models.json)
 *   node --import ./node_modules/tsx/dist/loader.mjs \
 *        --import ./scripts/proxy-preload.mjs \        # only needed behind an HTTP proxy
 *        ./scripts/trace-readonly-agent.mts "your prompt here"
 *
 * Defaults: model mimo/mimo-v2.5-pro, tools read,grep,find,ls (read-only), cwd = repo root.
 */

import { AuthStorage } from "../packages/coding-agent/src/core/auth-storage.ts";
import { createAgentSession } from "../packages/coding-agent/src/core/sdk.ts";
import { ModelRegistry } from "../packages/coding-agent/src/core/model-registry.ts";
import { SessionManager } from "../packages/coding-agent/src/core/session-manager.ts";

const promptText =
	process.argv.slice(2).join(" ") || "读 README.md 并总结 pi 是什么。先用 read 工具读取文件，再回答。";

const agentDir = process.env.PI_AGENT_DIR || `${process.env.HOME}/.pi/agent`;
const cwd = process.env.PI_CWD || process.cwd();
const providerModel = process.env.PI_MODEL || "mimo/mimo-v2.5-pro";
const [provider, modelId] = providerModel.split("/");

const auth = AuthStorage.create(`${agentDir}/auth.json`);
const reg = ModelRegistry.create(auth, `${agentDir}/models.json`);
const model = reg.find(provider, modelId);
if (model === undefined) {
	console.error(`model not found: ${providerModel}`);
	process.exit(1);
}

const { session } = await createAgentSession({
	cwd,
	agentDir,
	model,
	thinkingLevel: "off",
	tools: ["read", "grep", "find", "ls"],
	sessionManager: SessionManager.inMemory(cwd),
	modelRegistry: reg,
	authStorage: auth,
});

const dim = (s: string) => `\x1b[90m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;

console.log(dim(`model:   ${model.provider}/${model.id}  (${model.api})`));
console.log(dim(`baseUrl: ${model.baseUrl}`));
console.log(dim(`tools:   ${JSON.stringify(session.getActiveToolNames())}`));
console.log(dim(`prompt:  ${promptText}`));
console.log(dim("─".repeat(70)));

let mode: "none" | "thinking" | "text" = "none";
const header = (label: string, color: (s: string) => string) => {
	if (mode !== "none") process.stdout.write("\n");
	process.stdout.write(color(`\n[${label}]\n`));
};

session.subscribe((e: any) => {
	if (e.type === "message_update") {
		const ev = e.assistantMessageEvent;
		if (ev.type === "thinking_start") {
			header("thinking", yellow);
			mode = "thinking";
		} else if (ev.type === "thinking_delta") {
			process.stdout.write(yellow(ev.delta));
		} else if (ev.type === "text_start") {
			header("answer", green);
			mode = "text";
		} else if (ev.type === "text_delta") {
			process.stdout.write(ev.delta);
		}
	} else if (e.type === "tool_execution_start") {
		header(`tool call → ${e.toolName}`, cyan);
		mode = "none";
		console.log(cyan(`  args: ${JSON.stringify(e.args)}`));
	} else if (e.type === "tool_execution_end") {
		const text =
			typeof e.result === "string"
				? e.result
				: Array.isArray(e.result?.content)
					? e.result.content
							.filter((c: any) => c.type === "text")
							.map((c: any) => c.text)
							.join("")
					: JSON.stringify(e.result);
		const preview = String(text).slice(0, 300).replace(/\n/g, "\n  ");
		console.log(dim(`  result${e.isError ? " (ERROR)" : ""}: ${preview}${String(text).length > 300 ? " …" : ""}`));
		mode = "none";
	}
});

await session.prompt(promptText);
console.log(dim(`\n${"─".repeat(70)}`));
console.log(dim("done."));
process.exit(0);
