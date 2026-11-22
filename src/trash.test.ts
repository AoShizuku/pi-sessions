import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { moveToTrash } from "./trash.js";

function layout() {
	const root = mkdtempSync(join(tmpdir(), "pi-sessions-trash-"));
	const sessionDir = join(root, "sessions", "--D--work--");
	mkdirSync(sessionDir, { recursive: true });
	const file = join(sessionDir, "2026_abc.jsonl");
	writeFileSync(file, "session");
	return { root, sessionDir, file, trash: join(root, "pi-sessions", "trash") };
}

describe("moveToTrash", () => {
	it("moves the file under trash/<session dir name>/", async () => {
		const { file, trash } = layout();
		const result = await moveToTrash(file, "abc", trash);
		expect(result.file).toBe(join(trash, "--D--work--", "2026_abc.jsonl"));
		expect(existsSync(file)).toBe(false);
		expect(readFileSync(result.file, "utf8")).toBe("session");
		expect(result.subagents).toBeUndefined();
	});

	it("takes pi-subagent child sessions along", async () => {
		const { sessionDir, file, trash } = layout();
		const children = join(sessionDir, "subagents", "abc");
		mkdirSync(children, { recursive: true });
		writeFileSync(join(children, "child.jsonl"), "child");
		const other = join(sessionDir, "subagents", "other");
		mkdirSync(other, { recursive: true });

		const result = await moveToTrash(file, "abc", trash);
		expect(result.subagents).toBe(join(trash, "--D--work--", "subagents", "abc"));
		expect(readFileSync(join(result.subagents ?? "", "child.jsonl"), "utf8")).toBe("child");
		expect(existsSync(children)).toBe(false);
		expect(existsSync(other)).toBe(true);
	});

	it("never overwrites an earlier trashed file", async () => {
		const { sessionDir, file, trash } = layout();
		const first = await moveToTrash(file, "abc", trash);
		writeFileSync(file, "second");
		const second = await moveToTrash(file, "abc", trash);
		expect(second.file).not.toBe(first.file);
		expect(second.file.startsWith(join(trash, "--D--work--", "2026_abc."))).toBe(true);
		expect(second.file.endsWith(".jsonl")).toBe(true);
		expect(readFileSync(first.file, "utf8")).toBe("session");
		expect(readFileSync(second.file, "utf8")).toBe("second");
		expect(existsSync(join(sessionDir, "2026_abc.jsonl"))).toBe(false);
	});
});
