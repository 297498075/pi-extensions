import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { GenerateImageParams, GenerateVideoParams } from "../media-gen.ts";
import { showStatusModal } from "./status-modal.ts";

const defaultImageModel = "nano3";
const gateway = "mcp__magpie__call_tool";
export const reachesMagpie = () => [gateway];
const instanceSchema = Type.String({ pattern: "^gflow[0-9]+$", description: "Configured GFlow instance, e.g. gflow01." });
export const flowFields = {
	backend: Type.Optional(Type.Union([Type.Literal("mcp"), Type.Literal("http")], { description: "Override configured backend. mcp uses Magpie GFlow; requires confirmation." })),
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

export function createFlowGenerator() {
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
			prompt: params.prompt, profile: options.profile ?? "default", model: params.model ?? options.model ?? (video ? undefined : defaultImageModel),
			aspect: params.aspect ?? (params.width || params.height ? derivedAspect : options.aspect),
			resolution: params.resolution ?? options.resolution, count, wait: true,
			...(video ? { mode: images.length ? "i2v" : "t2v", initial_frame: images[0], duration: options.duration, max_credits: options.maxCredits }
				: { provider: "flow", reference_images: images.length ? images : undefined }),
		};
		const summary = [id, args.profile, args.model ?? "默认模型", "× " + count, args.aspect ?? "默认比例", args.resolution ?? "默认分辨率"].map(label).join(" · ");
		if (video && [options.duration, options.maxCredits].some(n => n !== undefined && (!Number.isInteger(n) || n < 0))) throw new Error("Invalid GFlow duration or maxCredits.");
		const cap = video ? `\n时长：${options.duration ?? "默认"} · 积分上限：${options.maxCredits ?? "未设置"}` : "";
		if (!ctx.hasUI || !await ctx.ui.confirm(`GFlow ${video ? "视频" : "图片"}生成`, `${summary}${cap}\n将向 Magpie 发送提示词和 ${images.length} 个参考路径，可能扣费。确认提交？`, { signal })) {
			throw new ApprovalDeclined("GFlow generation requires interactive confirmation. Not submitted.");
		}
		signal?.throwIfAborted();
		return { id, input: request(id, `generate_${kind}`, args) };
	}
	async function generate(ctx: ExtensionToolContext, signal: AbortSignal | undefined, kind: "image" | "video", options: FlowOptions,
		params: GenerateImageParams | GenerateVideoParams, images: string[], derivedAspect: string) {
		const { id, input } = await prepare(ctx, signal, kind, options, params, images, derivedAspect);
		const { result, isError } = await ctx.executeTool(gateway, input, { signal });
		return {
			content: [{ type: "text" as const, text: `${id}: GFlow server paths, not local downloads.${isError ? " Check status before resubmitting." : ""}` }, ...result.content],
			details: { backend: "mcp", instance: id, kind }, isError,
		};
	}
	return { prepare, generate };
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

// Command contexts cannot execute nested tools. Use only the global HTTP endpoint, never a project URL or shell credentials.
async function withMagpie<T>(dir: string, resolveEnv: (s: string) => string, run: (query: Query) => Promise<T>, timeoutMs = 60000) {
	const server = JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")).mcpServers.magpie;
	if (!server.url || server.enabled === false || server.auth || server.oauth) throw new Error();
	const headers = Object.fromEntries(Object.entries(server.headers ?? {}).map(([k, v]) => [k, resolveEnv(String(v))]));
	const { McpClient, StreamableHttpTransport } = await import("@earendil-works/pi-mcp");
	const client = new McpClient({ name: "media-gen", version: "1", requestTimeoutMs: timeoutMs });
	try {
		await client.connect(new StreamableHttpTransport({ url: server.url, headers }));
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
		lines.push("", kind === "image" ? `图片 · 扩展默认 ${defaultImageModel}` : "视频");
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
				lines = connected() ? (await withMagpie(dir(), resolveEnv, query =>
					models(query, config(ctx.cwd), args.trim() || undefined))).lines : offline;
			} catch {
				lines = ["无法读取模型目录，请检查实例名和全局 Magpie 连接。用法：/media-models [gflow01]"];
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
				const { id, input } = await generator.prepare(ctx, undefined, kind, config(ctx.cwd, kind), { prompt: match[2] }, []);
				const response = record(await withMagpie(dir(), resolveEnv, query => {
					submitted = true;
					return query(input);
				}, 600000));
				const blocks = Array.isArray(response.content) ? response.content : [];
				const output = blocks.filter(b => b.type === "text").map(b => b.text).join("\n")
					|| JSON.stringify(response.structuredContent ?? {});
				lines = [`${id} · ${response.isError ? "生成报错，重试前请检查任务" : "服务端结果（未下载到本机）"}`,
					...output.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "").split("\n")];
			} catch (err) {
				lines = [err instanceof ApprovalDeclined ? "未确认，未提交。" : submitted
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
					() => ["无法连接 Magpie。请检查全局 mcp.json 的 HTTP 配置和 pi-mcp 依赖。"]);
			} catch {
				lines = ["请检查 media-gen.json 和参数。用法：/media-usage [all|gflow01] [1–52]"];
			}
			await showStatusModal(ctx, "GFlow · 积分与用量", lines);
		},
	});
}
