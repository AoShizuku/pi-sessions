import type { SessionInfo } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { filterSessions, parseQuery } from "./search.js";

function session(path: string, name: string | undefined, body: string, cwd = "/w/project"): SessionInfo {
	return {
		path,
		id: path,
		cwd,
		name,
		created: new Date(0),
		modified: new Date(0),
		messageCount: 2,
		firstMessage: body,
		allMessagesText: body,
	};
}

describe("parseQuery", () => {
	it("splits words and keeps quoted phrases", () => {
		expect(parseQuery(`  Pi-HUD "click to open"  shells`)).toEqual(["pi-hud", "click to open", "shells"]);
		expect(parseQuery(`"unterminated phrase`)).toEqual(["unterminated phrase"]);
		expect(parseQuery("   ")).toEqual([]);
	});
});

describe("filterSessions", () => {
	const a = session("a", "设计 pi-hud 方案", "hover shells");
	const b = session("b", "测试 subagent", "pi-hud came up in passing");
	const c = session("c", undefined, "unrelated", "/w/pi-hud-repo");

	it("returns everything for a blank query", () => {
		expect(filterSessions([a, b, c], "")).toEqual([a, b, c]);
	});

	it("requires every term and ranks title hits first", () => {
		expect(filterSessions([b, a, c], "pi-hud")).toEqual([a, b, c]);
		expect(filterSessions([a, b, c], "pi-hud shells")).toEqual([a]);
	});

	it("matches phrases as a whole", () => {
		expect(filterSessions([a, b], `"came up"`)).toEqual([b]);
		expect(filterSessions([a, b], `"up came"`)).toEqual([]);
	});
});
