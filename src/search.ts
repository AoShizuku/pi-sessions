// Search over the listed sessions (DESIGN.md §2.3): whitespace-separated words and "quoted phrases", all must
// match title, message text or cwd; sessions whose title holds every word come first, then by recent activity.

import type { SessionInfo } from "@earendil-works/pi-coding-agent";

import { sessionTitle } from "./text.js";

/** Lowercased words and phrases of a query; empty for a blank query. */
export function parseQuery(query: string): string[] {
	const terms: string[] = [];
	const pattern = /"([^"]*)"?|(\S+)/g;
	for (const match of query.toLowerCase().matchAll(pattern)) {
		const term = (match[1] ?? match[2] ?? "").trim();
		if (term) terms.push(term);
	}
	return terms;
}

interface Haystack {
	readonly title: string;
	readonly all: string;
}

/** Lowercased text per session, rebuilt only when the session object changes (rename replaces it). */
const haystacks = new WeakMap<SessionInfo, Haystack>();

function haystackOf(session: SessionInfo): Haystack {
	let cached = haystacks.get(session);
	if (!cached) {
		const title = sessionTitle(session).toLowerCase();
		cached = { title, all: `${title}\n${session.allMessagesText.toLowerCase()}\n${session.cwd.toLowerCase()}` };
		haystacks.set(session, cached);
	}
	return cached;
}

/** Sessions matching every term, title hits first; the input order (most recent first) is kept otherwise. */
export function filterSessions(sessions: readonly SessionInfo[], query: string): SessionInfo[] {
	const terms = parseQuery(query);
	if (terms.length === 0) return [...sessions];
	const titleHits: SessionInfo[] = [];
	const bodyHits: SessionInfo[] = [];
	for (const session of sessions) {
		const hay = haystackOf(session);
		if (!terms.every((term) => hay.all.includes(term))) continue;
		if (terms.every((term) => hay.title.includes(term))) titleHits.push(session);
		else bodyHits.push(session);
	}
	return [...titleHits, ...bodyHits];
}
