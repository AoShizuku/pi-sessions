// The last turn of a session, as it will be after resuming (DESIGN.md §2.2): walk from the file's last entry
// back along parentId, find the last user message on that branch and the reply that followed it.

import { readFile } from "node:fs/promises";

import { type FileEntry, migrateSessionEntries, parseSessionEntries } from "@earendil-works/pi-coding-agent";

import { clean } from "./text.js";

/** How the last turn ended. `no-reply`: nothing with text came after the last user message. */
export type TurnStatus = "completed" | "interrupted" | "error" | "no-reply";

export interface Preview {
	/** Last user message on the resumed branch; undefined when the branch has none. */
	readonly user?: string;
	/** Last assistant text after that user message. */
	readonly assistant?: string;
	readonly status: TurnStatus;
}

/** Read a session file and extract its last turn. Never writes: no SessionManager.open (it may migrate in place). */
export async function readPreview(path: string): Promise<Preview> {
	const entries = parseSessionEntries(await readFile(path, "utf8"));
	migrateSessionEntries(entries);
	return previewFromEntries(entries);
}

interface Node {
	readonly id: string;
	readonly parentId: string | null;
	readonly entry: FileEntry;
}

/** Extract the last turn from parsed entries (header included or not). */
export function previewFromEntries(entries: readonly FileEntry[]): Preview {
	const branch = resumedBranch(entries);
	let userIndex = -1;
	for (let i = branch.length - 1; i >= 0; i--) {
		if (roleOf(branch[i]) === "user") {
			userIndex = i;
			break;
		}
	}
	if (userIndex < 0) return { status: "no-reply" };
	const user = messageText(branch[userIndex]);
	let assistant: string | undefined;
	let lastStop: unknown;
	for (let i = userIndex + 1; i < branch.length; i++) {
		const node = branch[i];
		if (roleOf(node) !== "assistant") continue;
		lastStop = (messageOf(node) as { stopReason?: unknown }).stopReason;
		const text = messageText(node);
		if (text) assistant = text;
	}
	const status: TurnStatus = lastStop === "aborted" ? "interrupted" : lastStop === "error" ? "error" : assistant ? "completed" : "no-reply";
	return { user: user || undefined, assistant, status };
}

/** Root-first entries from the file's last entry back to the root. Entries come from disk: shapes are checked. */
function resumedBranch(entries: readonly FileEntry[]): FileEntry[] {
	const byId = new Map<string, Node>();
	let leaf: Node | undefined;
	for (const entry of entries) {
		const raw = entry as { type?: unknown; id?: unknown; parentId?: unknown };
		if (raw.type === "session" || typeof raw.id !== "string") continue;
		const node: Node = { id: raw.id, parentId: typeof raw.parentId === "string" ? raw.parentId : null, entry };
		byId.set(node.id, node);
		leaf = node;
	}
	const branch: FileEntry[] = [];
	const seen = new Set<string>();
	for (let node = leaf; node && !seen.has(node.id); node = node.parentId ? byId.get(node.parentId) : undefined) {
		seen.add(node.id);
		branch.push(node.entry);
	}
	return branch.reverse();
}

function messageOf(entry: FileEntry | undefined): unknown {
	const raw = entry as { type?: unknown; message?: unknown } | undefined;
	return raw?.type === "message" ? raw.message : undefined;
}

function roleOf(entry: FileEntry | undefined): unknown {
	const message = messageOf(entry) as { role?: unknown } | undefined;
	return message?.role;
}

/** Text parts joined; images become [image]. Trimmed; empty when there is no text. */
function messageText(entry: FileEntry | undefined): string {
	const content = (messageOf(entry) as { content?: unknown } | undefined)?.content;
	if (typeof content === "string") return clean(content).trim();
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content as unknown[]) {
		const raw = part as { type?: unknown; text?: unknown } | null;
		if (raw?.type === "text" && typeof raw.text === "string") parts.push(raw.text);
		else if (raw?.type === "image") parts.push("[image]");
	}
	return clean(parts.join("\n")).trim();
}
