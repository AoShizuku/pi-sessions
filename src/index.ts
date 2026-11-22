// pi-sessions: /sessions (alias /talks), a session browser that previews each session's last turn (DESIGN.md). Lists come from
// SessionManager.list / listAll; resume goes through ctx.switchSession; delete moves files into a trash directory.

import { dirname, join } from "node:path";

import { type ExtensionAPI, type ExtensionCommandContext, getAgentDir, type SessionInfo, SessionManager } from "@earendil-works/pi-coding-agent";

import { readPreview } from "./preview.js";
import { createSettingsProvider } from "./settings.js";
import { exposeSettings } from "./shizuku-settings.js";
import { ago, cwdTail, samePath, sessionTitle } from "./text.js";
import { moveToTrash } from "./trash.js";
import { type PanelResult, type Scope, type SessionActions, SessionPanel, type SessionSource } from "./ui/panel.js";

/** /talks is a short alias: many commands start with "/se", so /sessions is slow to reach by completion. */
const COMMANDS = ["sessions", "talks"] as const;

export default function piSessions(pi: ExtensionAPI): void {
	let sessionDir: string | undefined;
	pi.on("session_start", (_event, ctx) => {
		try {
			sessionDir = ctx.sessionManager.getSessionDir();
		} catch {
			sessionDir = undefined;
		}
	});
	exposeSettings(pi, createSettingsProvider(trashDir(), () => sessionDir));
	for (const name of COMMANDS) {
		pi.registerCommand(name, {
			description:
				name === "sessions"
					? "Browse sessions with a preview of the last turn: search, resume, rename, delete"
					: "Alias of /sessions: browse sessions with a preview of the last turn",
			handler: (_args, ctx) => openSessions(pi, ctx),
		});
	}
}

async function openSessions(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
	const source = sourceFor(ctx);
	if (ctx.mode !== "tui") {
		ctx.ui.notify(describe(await source.load("current", () => {})), "info");
		return;
	}
	if (!ctx.isIdle()) {
		ctx.ui.notify("Wait for the current turn to finish, then open /sessions.", "warning");
		return;
	}
	const actions = actionsFor(pi, source.currentPath);
	const result = await ctx.ui.custom<PanelResult>((tui, theme, keys, done) => new SessionPanel(tui, theme, keys, source, actions, done));
	if (!result) return;
	if (samePath(result.path, source.currentPath)) {
		ctx.ui.notify("Already in this session.", "info");
		return;
	}
	// After this the old ctx is stale: pi rebuilds the runtime and reloads extensions.
	await ctx.switchSession(result.path);
}

function sourceFor(ctx: ExtensionCommandContext): SessionSource {
	const manager = ctx.sessionManager;
	const cwd = manager.getCwd();
	const sessionDir = manager.getSessionDir();
	// The read-only manager has no usesDefaultSessionDir(): a session dir directly under <agentDir>/sessions is the default layout.
	const defaultLayout = samePath(dirname(sessionDir), join(getAgentDir(), "sessions"));
	return {
		currentPath: manager.getSessionFile(),
		load: (scope: Scope, onProgress) =>
			scope === "current"
				? SessionManager.list(cwd, sessionDir, onProgress)
				: defaultLayout
					? SessionManager.listAll(onProgress)
					: SessionManager.listAll(sessionDir, onProgress),
		preview: readPreview,
	};
}

function actionsFor(pi: ExtensionAPI, currentPath: string | undefined): SessionActions {
	return {
		rename: async (session, name) => {
			if (samePath(session.path, currentPath)) pi.setSessionName(name);
			else SessionManager.open(session.path).appendSessionInfo(name);
		},
		remove: async (session) => {
			await moveToTrash(session.path, session.id, trashDir());
			return `moved "${sessionTitle(session)}" to trash`;
		},
	};
}

function trashDir(): string {
	return join(getAgentDir(), "pi-sessions", "trash");
}

/** Plain-text listing for modes without a TUI. */
function describe(sessions: readonly SessionInfo[]): string {
	if (sessions.length === 0) return "No sessions in this project.";
	return sessions.map((session) => `${ago(session.modified).padStart(4)}  ${sessionTitle(session)}  ${cwdTail(session.cwd)}`).join("\n");
}
