import type { KeybindingsManager, SessionInfo, Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it } from "vitest";

import type { Preview } from "../preview.js";
import { printable } from "./kit.js";
import { type PanelResult, type SessionActions, SessionPanel, type SessionSource, wrapBlock } from "./panel.js";

const theme = {
	fg: (_color: string, text: string) => text,
	bold: (text: string) => text,
	inverse: (text: string) => text,
	bg: (_color: string, text: string) => text,
	getBgAnsi: () => "",
} as unknown as Theme;

const KEYS: Record<string, string> = {
	"tui.select.cancel": "\x1b",
	"tui.select.up": "\x1b[A",
	"tui.select.down": "\x1b[B",
	"tui.select.confirm": "\r",
};
const keys = { matches: (data: string, id: string) => KEYS[id] === data, getKeys: () => [] } as unknown as KeybindingsManager;

const ESC = "\x1b";
const DOWN = "\x1b[B";
const ENTER = "\r";
const BACKSPACE = "\x7f";
const TAB = "\t";

const now = Date.now();
function session(path: string, name: string, cwd = "D:\\work\\pi-working\\demo-app", minutesAgo = 5): SessionInfo {
	return {
		path,
		id: path,
		cwd,
		name,
		created: new Date(now - 86_400_000),
		modified: new Date(now - minutesAgo * 60_000),
		messageCount: 12,
		firstMessage: name,
		allMessagesText: `${name} body`,
	};
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

interface Harness {
	panel: SessionPanel;
	result: () => PanelResult | "open";
	removed: string[];
	renamed: Array<[string, string]>;
	screen: (width?: number) => Promise<string[]>;
}

const panels: SessionPanel[] = [];
afterEach(() => {
	for (const panel of panels.splice(0)) panel.dispose();
});

function open(sessions: SessionInfo[], previews: Record<string, Preview>, currentPath?: string, all: SessionInfo[] = sessions): Harness {
	let result: PanelResult | "open" = "open";
	const removed: string[] = [];
	const renamed: Array<[string, string]> = [];
	const source: SessionSource = {
		currentPath,
		load: async (scope) => (scope === "current" ? sessions : all),
		preview: async (path) => {
			const preview = previews[path];
			if (!preview) throw new Error("missing");
			return preview;
		},
	};
	const actions: SessionActions = {
		rename: async (target, name) => {
			renamed.push([target.path, name]);
		},
		remove: async (target) => {
			removed.push(target.path);
			return "moved";
		},
	};
	const host = { requestRender: () => {}, terminal: { rows: 40 } };
	const panel = new SessionPanel(host, theme, keys, source, actions, (value) => {
		result = value;
	});
	panels.push(panel);
	const screen = async (width = 110) => {
		panel.render(width);
		await flush();
		panel.render(width);
		await flush();
		return panel.render(width);
	};
	return { panel, result: () => result, removed, renamed, screen };
}

const a = session("/s/a.jsonl", "确认 pi-betterTUI 圆点字符码位");
const b = session("/s/b.jsonl", "设计 pi-hud shells 点击方案", "/home/me/x/other", 120);
const previews: Record<string, Preview> = {
	"/s/a.jsonl": { user: "直接提交push吧。", assistant: "已提交并推送到 origin/main。\n\n本次改动：\n- failed 命令改为红色圆点", status: "completed" },
	"/s/b.jsonl": { user: "鼠标移动到 2 shells 上面", assistant: "half", status: "interrupted" },
};

describe("SessionPanel layout", () => {
	it("shows the list on the left and the last turn in a box on the right", async () => {
		const h = open([a, b], previews);
		const lines = await h.screen(110);
		const text = lines.join("\n");
		// The tabs and the count sit on the top edge.
		expect(lines[0]).toMatch(/^─ Current {2}All ─+ 2 sessions ─$/);
		expect(visibleWidth(lines[0]!)).toBe(110);
		expect(text).toContain("▎ 确认 pi-betterTUI 圆点字符码位");
		expect(text).toContain("You  直接提交push吧。");
		expect(text).toContain("AI   已提交并推送到 origin/main。");
		expect(text).toContain("     本次改动：");
		expect(text).toMatch(/╰─ …\/pi-working\/demo-app ─+╯/);
		expect(text).toContain("5m · 12 msgs");
		for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(110);
	});

	it("follows the selection and marks interrupted replies", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput(DOWN);
		const text = (await h.screen()).join("\n");
		expect(text).toContain("You  鼠标移动到 2 shells 上面");
		expect(text).toContain("AI   (interrupted) half");
		expect(text).toContain("…/x/other");
	});

	it("keeps every body row at full width when the list overflows", async () => {
		const many = Array.from({ length: 40 }, (_, i) => session(`/s/${i}.jsonl`, `会话 ${i}`));
		const h = open(many, {});
		const lines = await h.screen(110);
		const body = lines.slice(2, -2);
		expect(body.some((line) => line.includes("↓"))).toBe(true);
		for (const line of body) expect(visibleWidth(line)).toBe(110);
	});

	it("drops the box below 80 columns and shows the last user message under the selection", async () => {
		const h = open([a, b], previews);
		const text = (await h.screen(70)).join("\n");
		expect(text).not.toContain("╭─");
		expect(text).toContain("    You: 直接提交push吧。");
	});

	it("marks the current session", async () => {
		const h = open([a, b], previews, "/s/b.jsonl");
		const lines = await h.screen();
		expect(lines.find((line) => line.includes("设计 pi-hud"))).toContain("●");
		expect(lines.find((line) => line.includes("确认 pi-betterTUI"))).not.toContain("●");
	});
});

describe("SessionPanel keys", () => {
	it("enters search with / (or 、), keeps the filter on enter, and clears on esc before closing", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput("/");
		for (const char of "hud") h.panel.handleInput(char);
		let lines = await h.screen();
		expect(lines.at(-1)).toContain("search hud");
		expect(lines.join("\n")).toContain("设计 pi-hud");
		expect(lines.join("\n")).not.toContain("确认 pi-betterTUI");
		// Enter keeps the filter and returns to command mode.
		h.panel.handleInput(ENTER);
		expect(h.result()).toBe("open");
		lines = await h.screen();
		expect(lines.at(-1)).toContain('/ search "hud"');
		expect(lines.at(-1)).toContain("esc clear");
		// Esc clears the active filter first; a second esc closes the panel.
		h.panel.handleInput(ESC);
		expect((await h.screen()).join("\n")).toContain("确认 pi-betterTUI");
		expect(h.result()).toBe("open");
		// Chinese punctuation 、 also opens search; empty backspace leaves search mode.
		h.panel.handleInput("、");
		expect((await h.screen()).at(-1)).toContain("search ");
		h.panel.handleInput(BACKSPACE);
		expect((await h.screen()).at(-1)).toContain("/ search");
		h.panel.handleInput(ESC);
		expect(h.result()).toBeUndefined();
	});

	it("closes directly on q in command mode", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput("q");
		expect(h.result()).toBeUndefined();
	});

	it("resumes the selected session on enter", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput(DOWN);
		h.panel.handleInput(ENTER);
		expect(h.result()).toEqual({ path: "/s/b.jsonl", title: "设计 pi-hud shells 点击方案" });
	});

	it("deletes only on the second x and drops the row", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput("x");
		expect(h.removed).toEqual([]);
		expect((await h.screen()).at(-1)).toContain("press x again to move");
		h.panel.handleInput("x");
		await flush();
		expect(h.removed).toEqual(["/s/a.jsonl"]);
		const text = (await h.screen()).join("\n");
		expect(text).not.toContain("确认 pi-betterTUI");
		expect(text).toContain("moved");
	});

	it("any other key disarms the delete", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput("x");
		h.panel.handleInput("q");
		expect(h.result()).toBe("open");
		h.panel.handleInput("x");
		await flush();
		expect(h.removed).toEqual([]);
	});

	it("refuses to delete the current session", async () => {
		const h = open([a, b], previews, "/s/a.jsonl");
		await h.screen();
		h.panel.handleInput("x");
		h.panel.handleInput("x");
		await flush();
		expect(h.removed).toEqual([]);
		expect((await h.screen()).join("\n")).toContain("cannot delete the current session");
	});

	it("renames through the hint-line input on r", async () => {
		const h = open([a, b], previews);
		await h.screen();
		h.panel.handleInput("r");
		for (const char of " v2") h.panel.handleInput(char);
		h.panel.handleInput(ENTER);
		await flush();
		expect(h.renamed).toEqual([["/s/a.jsonl", "确认 pi-betterTUI 圆点字符码位 v2"]]);
		expect((await h.screen()).join("\n")).toContain("确认 pi-betterTUI 圆点字符码位 v2");
	});

	it("tab switches to all projects", async () => {
		const c = session("/s/c.jsonl", "另一个项目的会话", "/elsewhere/proj");
		const h = open([a], { ...previews, "/s/c.jsonl": { user: "q", status: "no-reply" } }, undefined, [a, c]);
		expect((await h.screen()).join("\n")).not.toContain("另一个项目的会话");
		h.panel.handleInput(TAB);
		expect((await h.screen()).join("\n")).toContain("另一个项目的会话");
	});
});

describe("wrapBlock", () => {
	it("drops blank lines and cuts with an ellipsis", () => {
		expect(wrapBlock("one\n\n\ntwo", 20, 5)).toEqual(["one", "two"]);
		expect(wrapBlock("one\ntwo\nthree", 20, 2)).toEqual(["one", "two…"]);
		const cut = wrapBlock("abcdefghij\nnext", 10, 1).map((line) => line.replace(/\x1b\[0m/g, ""));
		expect(cut).toEqual(["abcdefghi…"]);
		expect(wrapBlock("x", 10, 0)).toEqual([]);
	});
});

describe("printable", () => {
	it("decodes plain, Kitty CSI-u, and xterm modifyOtherKeys printable characters", () => {
		expect(printable("a")).toBe("a");
		expect(printable("\x1b[65;2u")).toBe("A");
		expect(printable("\x1b[27;2;65~")).toBe("A");
		expect(printable("\x1b[27;2;34~")).toBe('"');
		expect(printable("\x1b[27;5;65~")).toBeUndefined();
	});
});
