// Delete = move into <agentDir>/pi-sessions/trash/ (DESIGN.md §2.5). No `trash` command: it is usually missing on
// Windows, where pi's own picker then unlinks for good. pi-subagent's child sessions move along with the parent.

import { existsSync } from "node:fs";
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

export interface TrashResult {
	/** Where the session file now is. */
	readonly file: string;
	/** Where its subagents directory now is, when it had one. */
	readonly subagents?: string;
}

/** Move a session file (and `subagents/<sessionId>/` next to it) under `trashRoot/<session dir name>/`. */
export async function moveToTrash(sessionPath: string, sessionId: string, trashRoot: string): Promise<TrashResult> {
	const sessionDir = dirname(sessionPath);
	const targetDir = join(trashRoot, basename(sessionDir));
	await mkdir(targetDir, { recursive: true });
	const file = freePath(join(targetDir, basename(sessionPath)));
	await move(sessionPath, file);

	const children = join(sessionDir, "subagents", sessionId);
	if (!existsSync(children)) return { file };
	const childTarget = freePath(join(targetDir, "subagents", sessionId));
	await mkdir(dirname(childTarget), { recursive: true });
	await move(children, childTarget);
	return { file, subagents: childTarget };
}

/** `path`, or `path` with a timestamp before the extension when something is already there. */
function freePath(path: string): string {
	if (!existsSync(path)) return path;
	const ext = extname(path);
	const stem = ext ? path.slice(0, -ext.length) : path;
	for (let n = 0; ; n++) {
		const candidate = `${stem}.${Date.now()}${n ? `-${n}` : ""}${ext}`;
		if (!existsSync(candidate)) return candidate;
	}
}

/** Rename; across volumes (EXDEV) copy then remove. */
async function move(from: string, to: string): Promise<void> {
	try {
		await rename(from, to);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
		await cp(from, to, { recursive: true, errorOnExist: true, force: false });
		await rm(from, { recursive: true, force: true });
	}
}
