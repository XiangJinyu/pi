/**
 * Harness-level configuration.
 *
 * This module extracts the small set of HARDCODED parameters that actually
 * change model behavior (tool output limits, default tool set, system-prompt
 * guidelines, skill injection, context filenames) into a single configurable
 * surface, separate from the operational `settings.json` handled by
 * SettingsManager.
 *
 * The intent is a controlled "self-modification" interface: the model adjusts
 * how the harness runs by editing `harness.json`, not by patching framework
 * code. DEFAULT_HARNESS_CONFIG captures the exact values that were previously
 * hardcoded, so with no `harness.json` present behavior is identical.
 *
 * Files (highest precedence last):
 * - global:  <agentDir>/harness.json
 * - project: <cwd>/<CONFIG_DIR_NAME>/harness.json
 *
 * Files are parsed as JSONC (`//` line comments and trailing commas allowed) so
 * they can be self-documenting.
 */

import type { CacheRetention } from "@earendil-works/pi-ai";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { CONFIG_DIR_NAME, getAgentDir } from "../config.ts";
import { stripJsonComments } from "../utils/json.ts";
import { resolvePath } from "../utils/paths.ts";

export interface HarnessToolTruncation {
	/** Max lines per tool output before truncation. */
	maxLines: number;
	/** Max bytes per tool output before truncation. */
	maxBytes: number;
	/** Max chars per grep match line. */
	grepMaxLineLength: number;
}

export interface HarnessToolLimits {
	/** Default max entries returned by the ls tool. */
	ls: number;
	/** Default max results returned by the find tool. */
	find: number;
	/** Default max matches returned by the grep tool. */
	grep: number;
}

export interface HarnessBashConfig {
	/** Default bash timeout in seconds when the model omits one. null = no default timeout. */
	defaultTimeoutSeconds: number | null;
}

export interface HarnessReadImageConfig {
	/** Max width images are resized to before being sent to the model. */
	maxWidth: number;
	/** Max height images are resized to before being sent to the model. */
	maxHeight: number;
}

export interface HarnessReadConfig {
	image: HarnessReadImageConfig;
}

export interface HarnessToolsConfig {
	/** Built-in tools active at session start. */
	default: string[];
	truncation: HarnessToolTruncation;
	limits: HarnessToolLimits;
	bash: HarnessBashConfig;
	read: HarnessReadConfig;
}

export interface HarnessModelConfig {
	/** Sampling temperature. null = provider/model default (and ignored for thinking or temperature-locked models). */
	temperature: number | null;
	/** Max output tokens per response. null = model maximum (fitted around the thinking budget). */
	maxTokens: number | null;
	/** Prompt cache retention preference. null = provider default ("short"). */
	cacheRetention: CacheRetention | null;
}

export interface HarnessSystemPromptConfig {
	/** Opening role/identity paragraph. null = built-in default ("You are an expert coding assistant…"). Ignored when `custom` is set. */
	intro: string | null;
	/** Whether the built-in always-on guidelines ("Be concise", "Show file paths") are included. */
	defaultGuidelines: boolean;
	/** Whether the pi documentation pointer block is included. */
	includePiDocs: boolean;
	/** Extra guideline bullets appended to the default system-prompt guidelines. */
	guidelines: string[];
	/** Text appended to the system prompt. null = none. */
	append: string | null;
	/** Full replacement for the default system prompt. null = use default. */
	custom: string | null;
}

export interface HarnessSkillsConfig {
	/** Whether discovered skills are injected into the system prompt. */
	inject: boolean;
}

export interface HarnessContextConfig {
	/** Candidate context filenames discovered per directory (e.g. AGENTS.md, CLAUDE.md). */
	filenames: string[];
}

export interface HarnessConfig {
	tools: HarnessToolsConfig;
	model: HarnessModelConfig;
	systemPrompt: HarnessSystemPromptConfig;
	skills: HarnessSkillsConfig;
	context: HarnessContextConfig;
}

/**
 * Default harness config. Every value here equals the constant that was
 * previously hardcoded in the framework, so an absent harness.json is a no-op.
 *
 * Sources:
 * - tools.default: sdk.ts / agent-session.ts ["read","bash","edit","write"]
 * - tools.truncation: tools/truncate.ts DEFAULT_MAX_LINES / DEFAULT_MAX_BYTES / GREP_MAX_LINE_LENGTH
 * - tools.limits: ls.ts / find.ts / grep.ts DEFAULT_LIMIT
 * - tools.bash.defaultTimeoutSeconds: bash.ts (no default timeout)
 * - tools.read.image: utils/image-resize-core.ts DEFAULT 2000x2000
 * - model.*: previously unset (provider/model defaults; temperature unsent, maxTokens = model max, cacheRetention "short")
 * - systemPrompt.intro/defaultGuidelines/includePiDocs: system-prompt.ts built-in prompt body
 * - context.filenames: resource-loader.ts loadContextFileFromDir candidates
 */
export const DEFAULT_HARNESS_CONFIG: HarnessConfig = {
	tools: {
		default: ["read", "bash", "edit", "write"],
		truncation: {
			maxLines: 2000,
			maxBytes: 50 * 1024,
			grepMaxLineLength: 500,
		},
		limits: {
			ls: 500,
			find: 1000,
			grep: 100,
		},
		bash: {
			defaultTimeoutSeconds: null,
		},
		read: {
			image: {
				maxWidth: 2000,
				maxHeight: 2000,
			},
		},
	},
	model: {
		temperature: null,
		maxTokens: null,
		cacheRetention: null,
	},
	systemPrompt: {
		intro: null,
		defaultGuidelines: true,
		includePiDocs: true,
		guidelines: [],
		append: null,
		custom: null,
	},
	skills: {
		inject: true,
	},
	context: {
		filenames: ["AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"],
	},
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Deep merge two partial configs: nested objects merge recursively, arrays and
 * primitives are overridden wholesale. Same semantics as deepMergeSettings in
 * settings-manager.ts.
 */
function deepMerge<T>(base: T, overrides: unknown): T {
	if (!isPlainObject(base) || !isPlainObject(overrides)) {
		return (overrides === undefined ? base : overrides) as T;
	}
	const result: Record<string, unknown> = { ...base };
	for (const key of Object.keys(overrides)) {
		const overrideValue = overrides[key];
		if (overrideValue === undefined) {
			continue;
		}
		const baseValue = result[key];
		if (isPlainObject(baseValue) && isPlainObject(overrideValue)) {
			result[key] = deepMerge(baseValue, overrideValue);
		} else {
			result[key] = overrideValue;
		}
	}
	return result as T;
}

export type HarnessConfigScope = "global" | "project";

export interface HarnessConfigError {
	scope: HarnessConfigScope;
	error: Error;
}

/**
 * Storage backend for harness config. Mirrors SettingsManager's storage split so
 * tests can run without touching the filesystem.
 */
export interface HarnessConfigStorage {
	read(scope: HarnessConfigScope): string | undefined;
}

export class FileHarnessConfigStorage implements HarnessConfigStorage {
	private globalPath: string;
	private projectPath: string;

	constructor(cwd: string, agentDir: string) {
		this.globalPath = join(resolvePath(agentDir), "harness.json");
		this.projectPath = join(resolvePath(cwd), CONFIG_DIR_NAME, "harness.json");
	}

	read(scope: HarnessConfigScope): string | undefined {
		const path = scope === "global" ? this.globalPath : this.projectPath;
		if (!existsSync(path)) {
			return undefined;
		}
		return readFileSync(path, "utf-8");
	}
}

export class InMemoryHarnessConfigStorage implements HarnessConfigStorage {
	private global: string | undefined;
	private project: string | undefined;

	constructor(values: { global?: unknown; project?: unknown } = {}) {
		this.global = values.global === undefined ? undefined : JSON.stringify(values.global);
		this.project = values.project === undefined ? undefined : JSON.stringify(values.project);
	}

	read(scope: HarnessConfigScope): string | undefined {
		return scope === "global" ? this.global : this.project;
	}
}

/**
 * Loads and merges harness config: DEFAULT_HARNESS_CONFIG <- global <- project.
 * On parse error for a scope, that scope is skipped and the error recorded.
 */
export class HarnessConfigManager {
	private storage: HarnessConfigStorage;
	private config: HarnessConfig;
	private errors: HarnessConfigError[];

	private constructor(storage: HarnessConfigStorage) {
		this.storage = storage;
		const { config, errors } = HarnessConfigManager.loadFromStorage(storage);
		this.config = config;
		this.errors = errors;
	}

	/** Create a manager backed by harness.json files. */
	static create(cwd: string, agentDir: string = getAgentDir()): HarnessConfigManager {
		return new HarnessConfigManager(new FileHarnessConfigStorage(cwd, agentDir));
	}

	/** Create a manager from an arbitrary storage backend. */
	static fromStorage(storage: HarnessConfigStorage): HarnessConfigManager {
		return new HarnessConfigManager(storage);
	}

	/** Create an in-memory manager (no file I/O). */
	static inMemory(values: { global?: unknown; project?: unknown } = {}): HarnessConfigManager {
		return new HarnessConfigManager(new InMemoryHarnessConfigStorage(values));
	}

	private static loadScope(
		storage: HarnessConfigStorage,
		scope: HarnessConfigScope,
	): { value: unknown; error: Error | null } {
		const content = storage.read(scope);
		if (content === undefined) {
			return { value: undefined, error: null };
		}
		try {
			// Support JSONC: `//` line comments and trailing commas, so harness.json
			// can be self-documenting. Matches model-registry.ts / migrations.ts.
			return { value: JSON.parse(stripJsonComments(content)), error: null };
		} catch (error) {
			return { value: undefined, error: error as Error };
		}
	}

	private static loadFromStorage(storage: HarnessConfigStorage): {
		config: HarnessConfig;
		errors: HarnessConfigError[];
	} {
		const errors: HarnessConfigError[] = [];
		const globalLoad = HarnessConfigManager.loadScope(storage, "global");
		const projectLoad = HarnessConfigManager.loadScope(storage, "project");
		if (globalLoad.error) {
			errors.push({ scope: "global", error: globalLoad.error });
		}
		if (projectLoad.error) {
			errors.push({ scope: "project", error: projectLoad.error });
		}

		let config = DEFAULT_HARNESS_CONFIG;
		config = deepMerge(config, globalLoad.value);
		config = deepMerge(config, projectLoad.value);
		return { config, errors };
	}

	/** The fully merged config. All fields are present. */
	get(): HarnessConfig {
		return this.config;
	}

	/** Parse errors encountered while loading (empty if all scopes loaded cleanly). */
	getErrors(): HarnessConfigError[] {
		return [...this.errors];
	}

	/** Re-read from storage and re-merge. */
	reload(): void {
		const { config, errors } = HarnessConfigManager.loadFromStorage(this.storage);
		this.config = config;
		this.errors = errors;
	}
}
