import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FileEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import { previewFromEntries, readPreview } from "./preview.js";

let counter = 0;
const header = { type: "session", version: 3, id: "s1", timestamp: "2026-11-13T00:00:00.000Z", cwd: "/w" } as unknown as FileEntry;

function entry(parentId: string | null, body: Record<string, unknown>, id = `e${++counter}`): FileEntry {
	return { id, parentId, timestamp: "2026-11-13T00:00:00.000Z", ...body } as unknown as FileEntry;
}

const user = (parentId: string | null, content: unknown, id?: string) => entry(parentId, { type: "message", message: { role: "user", content, timestamp: 0 } }, id);
const assistant = (parentId: string | null, content: unknown, stopReason = "stop", id?: string) =>
	entry(parentId, { type: "message", message: { role: "assistant", content, stopReason } }, id);
const text = (value: string) => [{ type: "text", text: value }];

describe("previewFromEntries", () => {
	it("returns the last user message and the reply after it", () => {
		const entries = [
			header,
			user(null, "first", "u1"),
			assistant("u1", text("first reply"), "stop", "a1"),
			user("a1", "直接提交push吧。", "u2"),
			assistant("u2", [{ type: "toolCall", id: "t", name: "bash", arguments: {} }], "toolUse", "a2"),
			entry("a2", { type: "message", message: { role: "toolResult", content: text("ok") } }, "r1"),
			assistant("r1", text("已提交并推送。"), "stop", "a3"),
		];
		expect(previewFromEntries(entries)).toEqual({ user: "直接提交push吧。", assistant: "已提交并推送。", status: "completed" });
	});

	it("follows the branch of the file's last entry, not other branches", () => {
		const entries = [
			header,
			user(null, "root", "u1"),
			assistant("u1", text("root reply"), "stop", "a1"),
			user("a1", "abandoned branch", "u2"),
			assistant("u2", text("abandoned reply"), "stop", "a2"),
			// Branched back from a1; the latest entry lives on this branch.
			user("a1", "kept branch", "u3"),
			assistant("u3", text("kept reply"), "stop", "a3"),
			entry("a3", { type: "session_info", name: "named later" }, "i1"),
		];
		expect(previewFromEntries(entries)).toMatchObject({ user: "kept branch", assistant: "kept reply" });
	});

	it("does not borrow the previous turn's reply", () => {
		const entries = [header, user(null, "q1", "u1"), assistant("u1", text("r1"), "stop", "a1"), user("a1", "q2", "u2")];
		expect(previewFromEntries(entries)).toEqual({ user: "q2", assistant: undefined, status: "no-reply" });
	});

	it("marks interrupted and errored turns", () => {
		const interrupted = [header, user(null, "q", "u1"), assistant("u1", text("half"), "aborted", "a1")];
		expect(previewFromEntries(interrupted)).toEqual({ user: "q", assistant: "half", status: "interrupted" });
		const errored = [header, user(null, "q", "u1"), assistant("u1", [], "error", "a1")];
		expect(previewFromEntries(errored)).toEqual({ user: "q", assistant: undefined, status: "error" });
	});

	it("keeps the last text when a later assistant message has none", () => {
		const entries = [header, user(null, "q", "u1"), assistant("u1", text("done"), "stop", "a1"), assistant("a1", [], "stop", "a2")];
		expect(previewFromEntries(entries)).toMatchObject({ assistant: "done", status: "completed" });
	});

	it("shows images as [image] and strips control characters", () => {
		const entries = [header, user(null, [{ type: "text", text: "look\x1b[31m" }, { type: "image", data: "", mimeType: "image/png" }], "u1")];
		expect(previewFromEntries(entries).user).toBe("look[31m\n[image]");
	});

	it("handles a session without messages", () => {
		expect(previewFromEntries([header])).toEqual({ status: "no-reply" });
	});
});

describe("readPreview", () => {
	it("skips a half-written last line", async () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-sessions-preview-"));
		const file = join(dir, "s.jsonl");
		const lines = [header, user(null, "q", "u1"), assistant("u1", text("r"), "stop", "a1")].map((item) => JSON.stringify(item));
		writeFileSync(file, `${lines.join("\n")}\n{"type":"message","id":"x`);
		await expect(readPreview(file)).resolves.toEqual({ user: "q", assistant: "r", status: "completed" });
	});
});
