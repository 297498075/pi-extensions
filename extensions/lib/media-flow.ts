import { existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { GenerateImageParams, GenerateVideoParams } from "../media-gen.ts";
import { showStatusModal } from "./status-modal.ts";

const defaultImageModel = "nano3";
const defaultVideoModel = "omni_1_2_flash";
const gateway = "mcp__magpie__call_tool";
export const reachesMagpie = () => [gateway];
const instanceSchema = Type.String({ pattern: "^gflow[0-9]+$", description: "Configured GFlow instance, e.g. gflow01." });
export const flowFields = {
	backend: Type.Optional(Type.Union([Type.Literal("mcp"), Type.Literal("http")], { description: "Override configured backend. mcp uses Magpie GFlow (video generation requires confirmation)." })),
	instance: Type.Optional(instanceSchema),
	model: Type.Optional(Type.String({ minLength: 1, description: "MCP only: override the configured GFlow model." })),
	aspect: Type.Optional(Type.String({ pattern: "^[1-9][0-9]*:[1-9][0-9]*$", description: "MCP only: aspect ratio, e.g. 16:9." })),
	resolution: Type.Optional(Type.String({ minLength: 1, description: "MCP only: model-specific resolution." })),
	count: Type.Optional(Type.Integer({ minimum: 1, maximum: 4, description: "MCP only: number of outputs." })),
};

export interface FlowOptions {
	instances?: string[];
	strategy?: "first" | "round-robin";
	profile?: string;
	model?: string;
	aspect?: string;
	resolution?: string;
	count?: number;
	duration?: number;
	maxCredits?: number;
}

function instances(options: FlowOptions, requested?: string) {
	const list = options.instances ?? ["gflow01", "gflow02", "gflow03"];
	if (!Array.isArray(list) || !list.length || list.length > 16 || list.some(id => typeof id !== "string" || !/^gflow\d+$/.test(id))) {
		throw new Error("Invalid mcp.instances: expected 1–16 GFlow names.");
	}
	if (requested && !list.includes(requested)) throw new Error("Instance not in mcp.instances.");
	return requested ? [requested] : [...new Set(list)];
}

function request(id: string, action: string, args: object) {
	return { name: `${id}__gflow_${action}`, arguments: args };
}

type OutputPath = (cwd: string, kind: "image" | "video", extension: string) => string;

// Never accept an SSH destination from project configuration or from a tool response.
function downloadSource(dir: string, id: string) {
	const file = join(dir, "media-gen.json");
	if (!existsSync(file)) return;
	const source = JSON.parse(readFileSync(file, "utf8")).scp?.[id];
	if (!source) return;
	const { host, root } = source;
	if (typeof host !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(host)
		|| typeof root !== "string" || !/^(\/[a-zA-Z0-9_-]+)+$/.test(root)) throw new Error("Invalid global GFlow SCP mapping");
	return { host, root };
}

export function createFlowGenerator(pi: ExtensionAPI, dir: () => string, outputPath: OutputPath) {
	let cursor = 0;
	async function prepare(ctx: ExtensionContext, signal: AbortSignal | undefined, kind: "image" | "video", options: FlowOptions,
		params: GenerateImageParams | GenerateVideoParams, images: string[], derivedAspect?: string) {
		const list = instances(options, params.instance);
		const id = list[params.instance || options.strategy === "first" ? 0 : cursor++ % list.length];
		const count = params.count ?? options.count ?? 1;
		if (kind === "image" && ["mask", "markup", "complexity", "quality", "background", "outputFormat", "outputCompression", "moderation", "svg", "frameCount", "frameDurationMs"].some(key => key in params)) {
			throw new Error("HTTP image options are not supported by GFlow.");
		}
		if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error("MCP count must be 1–4.");
		const video = kind === "video";
		const args = {
			prompt: params.prompt, profile: options.profile ?? "default", model: params.model ?? options.model ?? (video ? defaultVideoModel : defaultImageModel),
			aspect: params.aspect ?? (params.width || params.height ? derivedAspect : options.aspect),
			resolution: params.resolution ?? options.resolution, count, wait: true,
			...(video ? { mode: images.length ? "i2v" : "t2v", initial_frame: images[0], duration: options.duration, max_credits: options.maxCredits }
				: { provider: "flow", reference_images: images.length ? images : undefined }),
		};
		if (video && [options.duration, options.maxCredits].some(n => n !== undefined && (!Number.isInteger(n) || n < 0))) throw new Error("Invalid GFlow duration or maxCredits.");
		const source = downloadSource(dir(), id);
		if (video) {
			const summary = [id, args.profile, args.model ?? "默认模型", "× " + count, args.aspect ?? "默认比例", args.resolution ?? "默认分辨率"].map(label).join(" · ");
			const transfer = source ? `\n生成后通过 SCP 从 ${source.host} 下载到本机。` : "";
			const cap = `\n时长：${options.duration ?? "默认"} · 积分上限：${options.maxCredits ?? "未设置"}`;
			if (!ctx.hasUI || !await ctx.ui.confirm("GFlow 视频生成", `${summary}${cap}${transfer}\n将向 Magpie 发送提示词和 ${images.length} 个参考路径，可能扣费。确认提交？`, { signal })) {
				throw new ApprovalDeclined("GFlow video generation requires interactive confirmation. Not submitted.");
			}
		}
		signal?.throwIfAborted();
		return { id, source, input: request(id, `generate_${kind}`, args) };
	}
	async function finish(cwd: string, kind: "image" | "video", source: ReturnType<typeof downloadSource>,
		response: unknown, failed: boolean, signal?: AbortSignal) {
		const files: string[] = [];
		const data = generationData(response);
		if (failed || data.status === "failed" || data.isError) {
			return { files, failed: true, message: generationFailure(data) + "请先检查任务，不要直接重试。" };
		}
		if (!source) return { files, failed: false, message: "服务端结果（未下载到本机）" };
		const paths = Array.isArray(data.files) ? data.files : [];
		if (data.status !== "completed" || !paths.length || paths.length > 4) {
			return { files, failed: false, message: "未收到可下载的已完成文件列表，请先检查服务端任务。" };
		}
		const lines: string[] = [];
		for (const path of paths) {
			let temp: string | undefined;
			try {
				const match = typeof path === "string" && /^\/data\/outputs\/(images|videos)\/(\d{4}-\d{2}-\d{2})\/([a-zA-Z0-9_-]+)\.(jpg|jpeg|png|webp|mp4|webm)$/.exec(path);
				if (!match || match[1] !== kind + "s" || /^(mp4|webm)$/.test(match[4]) !== (kind === "video")) throw new Error();
				const local = outputPath(cwd, kind, match[4]);
				temp = local + ".part";
				const remote = source.host + ":" + source.root + path.slice("/data/outputs".length);
				const result = await pi.exec("scp", ["-q", "-B", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10", remote, temp],
					{ cwd: dir(), timeout: 300000, signal });
				if (result.code !== 0 || !statSync(temp).size) throw new Error();
				renameSync(temp, local);
				files.push(local);
				lines.push("已保存：" + local);
			} catch {
				if (temp) {
					try { rmSync(temp, { force: true }); } catch { /* Do not mask the completed remote job. */ }
				}
				lines.push("服务端已生成，本机下载失败。请检查路径、SCP 和 SSH 权限，不要重新生成。");
			}
		}
		return { files, failed: false, message: lines.join("\n") };
	}
	async function generate(ctx: ExtensionToolContext, signal: AbortSignal | undefined, kind: "image" | "video", options: FlowOptions,
		params: GenerateImageParams | GenerateVideoParams, images: string[], derivedAspect: string) {
		const { id, input, source } = await prepare(ctx, signal, kind, options, params, images, derivedAspect);
		const { result, isError: toolError } = await ctx.executeTool(gateway, input, { signal });
		const done = await finish(ctx.cwd, kind, source, result.structuredContent ?? result, toolError, signal);
		return {
			content: [{ type: "text" as const, text: `${id}: ${done.message}` }, ...result.content],
			details: { backend: "mcp", instance: id, kind, files: done.files }, isError: done.failed,
		};
	}
	return { prepare, generate, finish };
}

function generationData(response: unknown): Record<string, unknown> {
	try {
		const payload = record(response);
		const data = payload.structuredContent ? record(payload.structuredContent) : payload;
		if (!data.status && Array.isArray(data.content)) return record(JSON.parse(String(record(data.content[0]).text)));
		return data;
	} catch {
		return {};
	}
}

// A failed worker task can arrive inside a successful MCP response.
function generationFailure(data: Record<string, unknown>): string {
	const error = data.error && typeof data.error === "object" && !Array.isArray(data.error) ? record(data.error) : {};
	const code = error.exit_code_legacy ?? error.exit_code;
	if (code === 11 && typeof error.detail === "string" && error.detail.includes("no duration control")) {
		return "当前账号和模型不提供所选时长（11）。请移除 video.mcp.duration 使用默认时长，或更换模型。";
	}
	if (code === 11) return "GFlow 配置或输入错误（11），请核对实例、模型和参数。";
	if (code === 45) return "GFlow 无法读取报价或报价超出积分上限（45）。";
	return "GFlow 生成失败。";
}

class ApprovalDeclined extends Error {}

const usageSchema = Type.Object({
	instance: Type.Optional(instanceSchema),
	weeks: Type.Optional(Type.Integer({ minimum: 1, maximum: 52, description: "Local generation history in weeks (default 1)." })),
});
type Query = (input: ReturnType<typeof request>) => Promise<unknown>;

// Extract only the fields displayed below. Raw reports include account and telemetry identifiers.
function record(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid GFlow report");
	return value as Record<string, unknown>;
}
function unpack(value: unknown) {
	const raw = record(value);
	if (raw.isError) throw new Error("MCP error");
	if (raw.structuredContent) return record(raw.structuredContent);
	if (!Array.isArray(raw.content)) return raw;
	return record(JSON.parse(String(record(raw.content[0]).text)));
}
function label(value: unknown) {
	return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, "").slice(0, 80) : "?";
}
function number(value: unknown) {
	if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid count");
	return value;
}
async function usage(query: Query, options: FlowOptions, instance?: string, weeks = 1) {
	if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) throw new Error("周数应为 1–52。");
	const reports = await Promise.all(instances(options, instance).map(async id => {
		const profile = options.profile ?? "default";
		const get = async (action: string, args: object) => unpack(await query(request(id, action, args)));
		const results = await Promise.allSettled([
			get("get_credits", { profile }).then(r => [`积分余额：${number(r.credits)}`]),
			get("image_usage", { profile }).then(r => {
				if (!Array.isArray(r.windows)) throw new Error();
				return r.windows.length ? r.windows.map(w => `24h ${label(w.pool)}：${number(w.images)} 张 · 预计重置 ${label(w.resets_at)}`) : ["24h 图片：无本地记录"];
			}),
			get("usage_stats", { weeks }).then(r => {
				if (!Array.isArray(r.generations)) throw new Error();
				return r.generations.length ? r.generations.map(g => `${label(g.month)} ${label(g.command)} / ${label(g.model)} · ${label(g.status)} × ${number(g.n)}`) : ["无本地生成记录"];
			}),
		]);
		return { instance: id, failed: results.filter(r => r.status === "rejected").length,
			lines: results.flatMap((r, i) => r.status === "fulfilled" ? r.value : [`${["积分余额", "图片用量", "生成统计"][i]}：查询失败`]) };
	}));
	const lines = [`余额按 ${label(options.profile ?? "default")} 查询。24h 图片与近 ${weeks} 周实例生成记录来自本地目录，不代表官方限额。`,
		...reports.flatMap(r => ["", r.instance, ...r.lines])];
	return { reports, lines };
}

class CommandError extends Error {}

// Pi skips peer installs for Git packages and its loader does not alias the standalone MCP client.
async function loadMcpClient(): Promise<typeof import("@earendil-works/pi-mcp")> {
	try {
		return await import("@earendil-works/pi-mcp");
	} catch {
		try {
			const manifest = nodeModule.findPackageJSON("@earendil-works/pi-mcp", join(getPackageDir(), "package.json"));
			if (!manifest) throw new Error();
			const { main } = JSON.parse(readFileSync(manifest, "utf8"));
			return await import(pathToFileURL(join(dirname(manifest), main)).href);
		} catch {
			throw new CommandError("无法加载 @earendil-works/pi-mcp。请检查 Pi 安装，或为扩展安装此依赖（主机回退需要 Node 22.14+）。");
		}
	}
}

// Command contexts cannot execute nested tools. Use only the global HTTP endpoint, never a project URL or shell credentials.
async function withMagpie<T>(dir: string, resolveEnv: (s: string) => string, run: (query: Query) => Promise<T>, timeoutMs = 60000) {
	let url: string;
	let headers: Record<string, string>;
	try {
		const server = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")).mcpServers.magpie;
		if (!server.url || server.enabled === false || server.auth || server.oauth) throw new Error();
		url = server.url;
		headers = Object.fromEntries(Object.entries(server.headers ?? {}).map(([k, v]) => [k, resolveEnv(String(v))]));
	} catch {
		throw new CommandError("全局 mcp.json 中的 Magpie HTTP 配置不可用，请检查地址、启用状态和请求头环境变量。");
	}
	const { McpClient, StreamableHttpTransport } = await loadMcpClient();
	const client = new McpClient({ name: "media-gen", version: "1", requestTimeoutMs: timeoutMs });
	try {
		await client.connect(new StreamableHttpTransport({ url, headers })).catch(() => {
			throw new CommandError("Magpie 连接失败，请检查网络和认证配置。");
		});
		return await run(input => client.callTool("call_tool", input));
	} finally {
		await client.close();
	}
}

async function models(query: Query, options: FlowOptions, instance?: string) {
	const id = instances(options, instance)[0];
	const catalog = unpack(await query(request(id, "list_models", { profile: options.profile ?? "default" })));
	const lines = [`${id} · GFlow 模型目录（名称或别名可用于 model，实际可用性取决于账号）`];
	for (const kind of ["image", "video"] as const) {
		const group = record(catalog[kind]);
		if (!Array.isArray(group.models)) throw new Error("Invalid GFlow model list");
		lines.push("", kind === "image" ? `图片 · 扩展默认 ${defaultImageModel}` : `视频 · 扩展默认 ${defaultVideoModel}`);
		for (const item of group.models) {
			const m = record(item);
			const names = [label(m.name), ...(Array.isArray(m.aliases) ? m.aliases.map(label) : [])];
			const info = [m.label && label(m.label), typeof m.ref_cap === "number" && `参考图 ≤ ${m.ref_cap}`,
				Array.isArray(m.durations) && `时长 ${m.durations.map(number).join("/")} 秒`,
				m.retires_on && `预计下线 ${label(m.retires_on)}`].filter(Boolean);
			lines.push(names.join(" / "), "  " + info.join(" · "));
		}
	}
	return { instance: id, lines };
}

function toolQuery(ctx: ExtensionToolContext, signal?: AbortSignal): Query {
	return async input => {
		const { result, isError } = await ctx.executeTool(gateway, input, { signal });
		if (isError) throw new Error("Magpie query failed");
		return result.structuredContent ?? result;
	};
}

export function registerFlow(pi: ExtensionAPI, config: (cwd: string, kind?: "image" | "video") => FlowOptions,
	dir: () => string, resolveEnv: (s: string) => string, generator: ReturnType<typeof createFlowGenerator>) {
	const connected = () => pi.getAllTools().some(t => t.name === gateway);
	const offline = ["Magpie 尚未连接或未启用，请检查 /mcp。"];
	pi.registerTool({
		name: "media_models", label: "Media Models", exposure: "deferred", reachesTools: reachesMagpie,
		parameters: Type.Object({ instance: Type.Optional(instanceSchema) }),
		description: "List GFlow image/video model IDs, aliases, reference limits, durations and retirement dates. Defaults to the first instance.",
		async execute(_id, params, signal, _update, ctx) {
			const report = await models(toolQuery(ctx, signal), config(ctx.cwd), params.instance);
			return { content: [{ type: "text", text: report.lines.join("\n") }], details: report };
		},
	});
	pi.registerCommand("media-models", {
		description: "查看 GFlow 图片和视频模型 [gflow01]",
		async handler(args, ctx) {
			let lines: string[];
			try {
				const options = config(ctx.cwd);
				const id = args.trim() || undefined;
				const allowed = instances(options);
				if (id && !allowed.includes(id)) lines = ["实例未配置。可选：" + allowed.join("、")];
				else lines = connected() ? (await withMagpie(dir(), resolveEnv, query => models(query, options, id))).lines : offline;
			} catch (err) {
				lines = [err instanceof CommandError ? err.message : "读取模型目录失败，请检查 media-gen.json 和 GFlow 实例的 list_models 服务。"];
			}
			await showStatusModal(ctx, "GFlow · 可配置模型", lines);
		},
	});
	pi.registerCommand("media-gen", {
		description: "直接生成：/media-gen image|video 提示词",
		async handler(args, ctx) {
			const match = /^(image|video)\s+([\s\S]+)$/.exec(args.trim());
			if (!match) return showStatusModal(ctx, "GFlow · 用法", ["/media-gen image 雨中的街道", "/media-gen video 镜头缓慢推近海面"]);
			if (!connected()) return showStatusModal(ctx, "GFlow", offline);
			const kind = match[1] === "image" ? "image" : "video";
			let lines: string[];
			let submitted = false;
			try {
				const { id, input, source } = await generator.prepare(ctx, undefined, kind, config(ctx.cwd, kind), { prompt: match[2] }, []);
				const response = record(await withMagpie(dir(), resolveEnv, query => {
					submitted = true;
					return query(input);
				}, 600000));
				const blocks = Array.isArray(response.content) ? response.content : [];
				const output = blocks.filter(b => b.type === "text").map(b => b.text).join("\n")
					|| JSON.stringify(response.structuredContent ?? {});
				const done = await generator.finish(ctx.cwd, kind, source, response, !!response.isError);
				lines = [`${id} · ${done.message}`,
					...output.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "").split("\n")];
			} catch (err) {
				lines = [err instanceof CommandError ? err.message : err instanceof ApprovalDeclined ? "未确认，未提交。" : submitted
					? "未收到完整结果。可能已扣费，请先检查服务端任务，不要直接重试。" : "未提交，请检查生成配置和 Magpie 连接。"];
			}
			await showStatusModal(ctx, "GFlow · 生成", lines);
		},
	});
	pi.registerTool({
		name: "media_usage", label: "Media Usage", exposure: "deferred", parameters: usageSchema, reachesTools: reachesMagpie,
		description: "Read GFlow credit balance, 24h local image usage and generation history from Magpie. Defaults to all configured instances.",
		async execute(_id, params, signal, _update, ctx) {
			const { reports, lines } = await usage(toolQuery(ctx, signal), config(ctx.cwd), params.instance, params.weeks);
			return { content: [{ type: "text", text: lines.join("\n") }], details: { reports }, isError: reports.every(r => r.failed === 3) };
		},
	});
	pi.registerCommand("media-usage", {
		description: "查询 Magpie 积分与用量 [all|gflow01] [周数]",
		async handler(args, ctx) {
			const [target = "all", n = "1", extra] = args.trim().split(/\s+/).filter(Boolean);
			let lines: string[];
			try {
				const options = config(ctx.cwd);
				const id = target === "all" ? undefined : target;
				instances(options, id);
				if (extra || !/^([1-9]|[1-4]\d|5[0-2])$/.test(n)) throw new Error();
				if (!connected()) lines = offline;
				else lines = await withMagpie(dir(), resolveEnv, query => usage(query, options, id, Number(n))).then(r => r.lines,
					err => [err instanceof CommandError ? err.message : "无法读取 Magpie 用量。"]);
			} catch {
				lines = ["请检查 media-gen.json 和参数。用法：/media-usage [all|gflow01] [1–52]"];
			}
			await showStatusModal(ctx, "GFlow · 积分与用量", lines);
		},
	});
}
