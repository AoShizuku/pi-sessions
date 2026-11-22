import { describe, expect, it } from "vitest";

import { ago, clean, cwdTail, oneLine, samePath, sessionTitle } from "./text.js";

describe("cwdTail", () => {
	it("keeps the last two segments", () => {
		expect(cwdTail("D:\\Users\\me\\work\\demo-app")).toBe("…/work/demo-app");
		expect(cwdTail("/home/me/work/project")).toBe("…/work/project");
	});

	it("leaves short paths as they are", () => {
		expect(cwdTail("/project")).toBe("/project");
		expect(cwdTail("C:\\work")).toBe("C:\\work");
	});
});

describe("ago", () => {
	const now = Date.UTC(2026, 10, 13, 12);
	const before = (seconds: number) => new Date(now - seconds * 1000);

	it("steps through units", () => {
		expect(ago(before(10), now)).toBe("now");
		expect(ago(before(5 * 60), now)).toBe("5m");
		expect(ago(before(2 * 3600), now)).toBe("2h");
		expect(ago(before(3 * 86400), now)).toBe("3d");
		expect(ago(before(65 * 86400), now)).toBe("2mo");
		expect(ago(before(400 * 86400), now)).toBe("1y");
	});

	it("treats future times as now", () => {
		expect(ago(new Date(now + 60_000), now)).toBe("now");
	});
});

describe("sessionTitle", () => {
	it("prefers the name, then the first message, then the file name", () => {
		expect(sessionTitle({ name: " 设计  方案 ", firstMessage: "hi", path: "/s/a.jsonl" })).toBe("设计 方案");
		expect(sessionTitle({ name: undefined, firstMessage: "line one\nline two", path: "/s/a.jsonl" })).toBe("line one line two");
		expect(sessionTitle({ name: undefined, firstMessage: "(no messages)", path: "/s/2026_abc.jsonl" })).toBe("2026_abc");
	});
});

describe("clean / oneLine", () => {
	it("drops control characters but keeps newlines in clean", () => {
		expect(clean("a\x1b[31mb\r\nc\td")).toBe("a[31mb\nc  d");
	});

	it("collapses whitespace in oneLine", () => {
		expect(oneLine("  a \n\n b  ")).toBe("a b");
		expect(oneLine(undefined)).toBe("");
	});
});

describe("samePath", () => {
	it("ignores separator style", () => {
		expect(samePath("C:/a/b.jsonl", "C:\\a\\b.jsonl")).toBe(true);
		expect(samePath("/a/b", undefined)).toBe(false);
	});
});
