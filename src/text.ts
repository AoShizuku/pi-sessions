// Plain-text helpers shared by the panel and the non-TUI listing (DESIGN.md §2.1).

import { basename } from "node:path";

import type { SessionInfo } from "@earendil-works/pi-coding-agent";

/** Control characters other than tab and newline; session text must not move the cursor or set colors. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;

/** Strip control characters and expand tabs, keeping newlines. */
export function clean(text: string): string {
	return text.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(CONTROL, "");
}

/** Collapse all whitespace (newlines included) into single spaces. */
export function oneLine(text: string | undefined): string {
	return clean(text ?? "")
		.replace(/\s+/g, " ")
		.trim();
}

/** The row title: session name, else the first user message, else the file name. */
export function sessionTitle(info: Pick<SessionInfo, "name" | "firstMessage" | "path">): string {
	const name = oneLine(info.name);
	if (name) return name;
	const first = oneLine(info.firstMessage);
	if (first && first !== "(no messages)") return first;
	return basename(info.path, ".jsonl");
}

/** Compact relative time: now, 5m, 2h, 3d, 4mo, 1y. */
export function ago(date: Date, now: number = Date.now()): string {
	const seconds = Math.max(0, Math.floor((now - date.getTime()) / 1000));
	if (seconds < 60) return "now";
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d`;
	const months = Math.floor(days / 30);
	if (months < 12) return `${months}mo`;
	return `${Math.floor(days / 365)}y`;
}

/** The last two segments of a path, enough to tell projects apart: …/pi-working/demo-app. */
export function cwdTail(cwd: string): string {
	const parts = cwd.split(/[\\/]+/).filter(Boolean);
	if (parts.length <= 2) return cwd;
	return `…/${parts.slice(-2).join("/")}`;
}

/** Same file, ignoring separator style and (on Windows) case. */
export function samePath(a: string | undefined, b: string | undefined): boolean {
	if (!a || !b) return false;
	const norm = (path: string) => {
		const unified = path.replace(/\\/g, "/").replace(/\/+$/, "");
		return process.platform === "win32" ? unified.toLowerCase() : unified;
	};
	return norm(a) === norm(b);
}
