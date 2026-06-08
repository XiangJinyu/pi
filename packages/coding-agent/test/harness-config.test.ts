import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_DIR_NAME } from "../src/config.ts";
import { DEFAULT_HARNESS_CONFIG, HarnessConfigManager } from "../src/core/harness-config.ts";

describe("HarnessConfigManager", () => {
	describe("defaults", () => {
		it("returns DEFAULT_HARNESS_CONFIG when no config is present", () => {
			const mgr = HarnessConfigManager.inMemory();
			expect(mgr.get()).toEqual(DEFAULT_HARNESS_CONFIG);
			expect(mgr.getErrors()).toEqual([]);
		});

		it("captures the previously-hardcoded values", () => {
			const cfg = HarnessConfigManager.inMemory().get();
			expect(cfg.tools.default).toEqual(["read", "bash", "edit", "write"]);
			expect(cfg.tools.truncation.maxLines).toBe(2000);
			expect(cfg.tools.truncation.maxBytes).toBe(50 * 1024);
			expect(cfg.tools.truncation.grepMaxLineLength).toBe(500);
			expect(cfg.tools.limits).toEqual({ ls: 500, find: 1000, grep: 100 });
			expect(cfg.tools.bash.defaultTimeoutSeconds).toBeNull();
			expect(cfg.tools.read.image).toEqual({ maxWidth: 2000, maxHeight: 2000 });
			expect(cfg.model).toEqual({ temperature: null, maxTokens: null, cacheRetention: null });
			expect(cfg.systemPrompt.intro).toBeNull();
			expect(cfg.systemPrompt.defaultGuidelines).toBe(true);
			expect(cfg.systemPrompt.includePiDocs).toBe(true);
			expect(cfg.skills.inject).toBe(true);
			expect(cfg.context.filenames).toContain("AGENTS.md");
			expect(cfg.context.filenames).toContain("CLAUDE.md");
		});
	});

	describe("merging", () => {
		it("deep-merges nested objects, leaving untouched fields at default", () => {
			const mgr = HarnessConfigManager.inMemory({
				global: { tools: { truncation: { maxLines: 100 } } },
			});
			const cfg = mgr.get();
			expect(cfg.tools.truncation.maxLines).toBe(100);
			// Sibling fields keep defaults.
			expect(cfg.tools.truncation.maxBytes).toBe(50 * 1024);
			expect(cfg.tools.limits.grep).toBe(100);
		});

		it("overrides arrays wholesale (no element merge)", () => {
			const mgr = HarnessConfigManager.inMemory({
				global: { tools: { default: ["read"] } },
			});
			expect(mgr.get().tools.default).toEqual(["read"]);
		});

		it("project scope takes precedence over global", () => {
			const mgr = HarnessConfigManager.inMemory({
				global: { skills: { inject: false }, tools: { limits: { ls: 10 } } },
				project: { tools: { limits: { ls: 20 } } },
			});
			const cfg = mgr.get();
			// project wins for ls
			expect(cfg.tools.limits.ls).toBe(20);
			// global-only field survives
			expect(cfg.skills.inject).toBe(false);
			// untouched default survives
			expect(cfg.tools.limits.find).toBe(1000);
		});

		it("applies systemPrompt overrides", () => {
			const mgr = HarnessConfigManager.inMemory({
				project: {
					systemPrompt: { guidelines: ["Prefer rg over grep"], custom: "You are terse.", append: "Be brief." },
				},
			});
			const cfg = mgr.get();
			expect(cfg.systemPrompt.guidelines).toEqual(["Prefer rg over grep"]);
			expect(cfg.systemPrompt.custom).toBe("You are terse.");
			expect(cfg.systemPrompt.append).toBe("Be brief.");
		});

		it("applies model sampling overrides", () => {
			const mgr = HarnessConfigManager.inMemory({
				global: { model: { temperature: 0.2 } },
				project: { model: { maxTokens: 4096, cacheRetention: "long" } },
			});
			const cfg = mgr.get();
			expect(cfg.model.temperature).toBe(0.2);
			expect(cfg.model.maxTokens).toBe(4096);
			expect(cfg.model.cacheRetention).toBe("long");
		});

		it("applies image and prompt-section toggles", () => {
			const mgr = HarnessConfigManager.inMemory({
				project: {
					tools: { read: { image: { maxWidth: 1024 } } },
					systemPrompt: { intro: "You are Pi.", defaultGuidelines: false, includePiDocs: false },
				},
			});
			const cfg = mgr.get();
			// sibling default preserved
			expect(cfg.tools.read.image.maxWidth).toBe(1024);
			expect(cfg.tools.read.image.maxHeight).toBe(2000);
			expect(cfg.systemPrompt.intro).toBe("You are Pi.");
			expect(cfg.systemPrompt.defaultGuidelines).toBe(false);
			expect(cfg.systemPrompt.includePiDocs).toBe(false);
		});
	});

	describe("error handling", () => {
		it("falls back to defaults and records an error on malformed JSON", () => {
			const mgr = HarnessConfigManager.fromStorage({
				read: (scope) => (scope === "project" ? "{ not valid json" : undefined),
			});
			expect(mgr.get()).toEqual(DEFAULT_HARNESS_CONFIG);
			const errors = mgr.getErrors();
			expect(errors).toHaveLength(1);
			expect(errors[0].scope).toBe("project");
		});
	});

	describe("file storage", () => {
		const testDir = join(process.cwd(), "test-harness-config-tmp");
		const agentDir = join(testDir, "agent");
		const projectDir = join(testDir, "project");

		beforeEach(() => {
			if (existsSync(testDir)) {
				rmSync(testDir, { recursive: true });
			}
			mkdirSync(agentDir, { recursive: true });
			mkdirSync(join(projectDir, CONFIG_DIR_NAME), { recursive: true });
		});

		afterEach(() => {
			if (existsSync(testDir)) {
				rmSync(testDir, { recursive: true });
			}
		});

		it("loads global and project harness.json files and reloads on change", () => {
			writeFileSync(join(agentDir, "harness.json"), JSON.stringify({ tools: { limits: { ls: 7 } } }));
			const mgr = HarnessConfigManager.create(projectDir, agentDir);
			expect(mgr.get().tools.limits.ls).toBe(7);

			writeFileSync(
				join(projectDir, CONFIG_DIR_NAME, "harness.json"),
				JSON.stringify({ tools: { limits: { ls: 9 } } }),
			);
			mgr.reload();
			expect(mgr.get().tools.limits.ls).toBe(9);
		});

		it("is a no-op when no harness.json exists", () => {
			const mgr = HarnessConfigManager.create(projectDir, agentDir);
			expect(mgr.get()).toEqual(DEFAULT_HARNESS_CONFIG);
		});
	});
});
