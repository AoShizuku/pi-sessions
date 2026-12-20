// The /sessions panel (DESIGN.md §2.1): session list on the left, the selected session's last turn in a box on the
// right, like /provider's Providers tab. Command mode by default (/ to search); destructive keys need a second press.

import type { KeybindingsManager, SessionInfo, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Input, matchesKey, type TuiMouseEvent, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

import type { Preview } from "../preview.js";
import { filterSessions } from "../search.js";
import { ago, cwdTail, oneLine, samePath, sessionTitle } from "../text.js";
import { Confirm, col, cursorBar, fit, follow, onSurface, pasted, printable, titledRule } from "./kit.js";

export type Scope = "current" | "all";

/** Same shape as pi's SessionListProgress, which the package index does not export. */
export type ListProgress = (loaded: number, total: number, partialSessions?: readonly SessionInfo[]) => void;

/** Where sessions and previews come from; the extension entry binds it to pi. */
export interface SessionSource {
	load(scope: Scope, onProgress: ListProgress): Promise<SessionInfo[]>;
	preview(path: string): Promise<Preview>;
	readonly currentPath: string | undefined;
}

/** Side effects the panel asks for. Both may throw; the panel shows the error. */
export interface SessionActions {
	rename(session: SessionInfo, name: string): Promise<void>;
	/** Returns the notice to show. */
	remove(session: SessionInfo): Promise<string>;
}

export interface PanelHost {
	requestRender(): void;
	readonly terminal: { readonly rows: number };
}

/** The session to resume, or undefined when the panel was closed. */
export type PanelResult = { readonly path: string; readonly title: string } | undefined;

interface ScopeState {
	sessions: SessionInfo[];
	loading: boolean;
	progress?: { loaded: number; total: number };
	error?: string;
}

type PreviewSlot = { readonly modified: number; readonly value: Preview | { readonly error: string } };

const NOTICE_MS = 5000;
/** Width of the "You" / "AI" label column inside the preview box. */
const LABEL_WIDTH = 5;
/** Lines of the last user message shown before it is cut. */
const USER_LINES = 3;

export class SessionPanel implements Component {
	private scope: Scope = "current";
	private readonly scopes = new Map<Scope, ScopeState>();
	private query = "";
	private searching = false;
	private sel = 0;
	private selPath: string | undefined;
	private top = 0;
	private renaming: { session: SessionInfo; input: Input } | undefined;
	private readonly confirm = new Confirm();
	private notice: { text: string; level: "info" | "error"; at: number } | undefined;
	private readonly previews = new Map<string, PreviewSlot>();
	private previewInFlight: string | undefined;
	private previewWanted: SessionInfo | undefined;
	private readonly ticker: ReturnType<typeof setInterval>;
	private closed = false;
	private _focused = false;

	constructor(
		private readonly host: PanelHost,
		private readonly theme: Theme,
		private readonly keys: KeybindingsManager,
		private readonly source: SessionSource,
		private readonly actions: SessionActions,
		private readonly done: (result: PanelResult) => void,
	) {
		this.loadScope("current");
		// Relative times and notices change while nothing else redraws.
		this.ticker = setInterval(() => host.requestRender(), 1000);
	}

	get focused(): boolean {
		return this._focused;
	}

	set focused(value: boolean) {
		this._focused = value;
		if (this.renaming) this.renaming.input.focused = value;
	}

	// ── data ────────────────────────────────────────────────────────────────

	private loadScope(scope: Scope): void {
		const state: ScopeState = { sessions: [], loading: true };
		this.scopes.set(scope, state);
		this.source
			.load(scope, (loaded, total, partial) => {
				state.progress = { loaded, total };
				if (partial) state.sessions = [...partial];
				this.host.requestRender();
			})
			.then((sessions) => {
				state.sessions = sessions;
			})
			.catch((error: unknown) => {
				state.error = errorText(error);
			})
			.finally(() => {
				state.loading = false;
				state.progress = undefined;
				if (!this.closed) this.host.requestRender();
			});
	}

	private state(): ScopeState {
		let state = this.scopes.get(this.scope);
		if (!state) {
			this.loadScope(this.scope);
			state = this.scopes.get(this.scope) as ScopeState;
		}
		return state;
	}

	private items(): SessionInfo[] {
		const items = filterSessions(this.state().sessions, this.query);
		// Keep the selection on the same session while the list fills in or changes.
		const at = this.selPath ? items.findIndex((session) => session.path === this.selPath) : -1;
		if (at >= 0) this.sel = at;
		this.sel = Math.max(0, Math.min(this.sel, items.length - 1));
		return items;
	}

	private select(items: readonly SessionInfo[], index: number): void {
		this.sel = Math.max(0, Math.min(index, items.length - 1));
		this.selPath = items[this.sel]?.path;
	}

	/** The cached preview, or "loading" after asking for it. Only the latest wanted session is read next. */
	private previewFor(session: SessionInfo): PreviewSlot["value"] | "loading" {
		const slot = this.previews.get(session.path);
		if (slot && slot.modified === session.modified.getTime()) return slot.value;
		this.previewWanted = session;
		if (!this.previewInFlight) this.readPreview(session);
		return "loading";
	}

	private readPreview(session: SessionInfo): void {
		this.previewInFlight = session.path;
		this.source
			.preview(session.path)
			.then(
				(preview): PreviewSlot["value"] => preview,
				(error: unknown) => ({ error: errorText(error) }),
			)
			.then((value) => {
				this.previews.set(session.path, { modified: session.modified.getTime(), value });
				this.previewInFlight = undefined;
				if (this.closed) return;
				const next = this.previewWanted;
				this.previewWanted = undefined;
				if (next && next !== session && this.previews.get(next.path)?.modified !== next.modified.getTime()) this.readPreview(next);
				this.host.requestRender();
			});
	}

	private setNotice(text: string, level: "info" | "error" = "info"): void {
		this.notice = { text, level, at: Date.now() };
	}

	// ── render ──────────────────────────────────────────────────────────────

	private bodyHeight(): number {
		return Math.min(22, Math.max(6, Math.floor(this.host.terminal.rows * 0.6) - 4));
	}

	render(width: number): string[] {
		const lines = [this.header(width), "", ...this.body(width), "", this.hint(width)];
		return lines.map((line) => truncateToWidth(line, width, ""));
	}

	private header(width: number): string {
		const { theme } = this;
		const tab = (name: Scope, label: string) => (this.scope === name ? theme.bold(theme.fg("accent", label)) : theme.fg("dim", label));
		// The tabs sit on the top edge, which carries on the editor's top border; the state goes on its right.
		const left = `${tab("current", "Current")}  ${tab("all", "All")}`;
		const state = this.state();
		let right: string;
		if (this.notice && Date.now() - this.notice.at < NOTICE_MS) {
			right = theme.fg(this.notice.level === "error" ? "error" : "success", this.notice.text);
		} else if (state.loading) {
			right = theme.fg("dim", state.progress ? `loading ${state.progress.loaded}/${state.progress.total}` : "loading…");
		} else {
			const total = state.sessions.length;
			const shown = this.query ? `${filterSessions(state.sessions, this.query).length}/${total}` : `${total}`;
			right = theme.fg("dim", `${shown} session${total === 1 ? "" : "s"}`);
		}
		return titledRule(width, (rule) => theme.fg("borderMuted", rule), left, right);
	}

	private body(width: number): string[] {
		const { theme } = this;
		const height = this.bodyHeight();
		const state = this.state();
		const items = this.items();
		const pad = (lines: string[]) => [...lines, ...Array<string>(Math.max(0, height - lines.length)).fill("")];
		if (items.length === 0) {
			const message = state.error
				? theme.fg("error", `  ${state.error}`)
				: theme.fg("dim", state.loading ? "  loading…" : this.query ? "  Nothing matches." : this.scope === "current" ? "  No sessions in this project. Tab for all projects." : "  No sessions.");
			return pad([message]);
		}

		const withBox = width >= 80;
		const leftWidth = withBox ? Math.min(40, Math.max(28, Math.floor(width * 0.35))) : width;
		const selected = items[this.sel];
		const armed = selected !== undefined && this.confirm.isArmed(selected.path);
		const left: string[] = [];
		let selectedLine = 0;
		items.forEach((session, index) => {
			const isSelected = index === this.sel;
			if (isSelected) selectedLine = left.length;
			left.push(this.row(session, isSelected, isSelected && armed, leftWidth));
			if (isSelected && !withBox) left.push(this.narrowPreview(session, leftWidth));
		});
		const viewport = Math.min(height, left.length);
		// In narrow mode the line under the selected row belongs to it: keep both on screen.
		if (!withBox) this.top = follow(this.top, selectedLine + 1, viewport, left.length);
		this.top = follow(this.top, selectedLine, viewport, left.length);
		const visible = left.slice(this.top, this.top + viewport);
		const below = left.length - this.top - viewport;
		if (below > 0) visible[visible.length - 1] = theme.fg("dim", fit(`  ↓ ${below} more`, leftWidth));
		if (this.top > 0 && visible.length > 1) visible[0] = theme.fg("dim", fit(`  ↑ ${this.top} more`, leftWidth));
		if (!withBox || !selected) return pad(visible);

		const right = this.previewBox(selected, width - leftWidth - 2, height);
		const out: string[] = [];
		for (let i = 0; i < height; i++) out.push(`${visible[i] ?? " ".repeat(leftWidth)}  ${right[i] ?? ""}`);
		return out;
	}

	private row(session: SessionInfo, selected: boolean, armed: boolean, width: number): string {
		const { theme } = this;
		const current = samePath(session.path, this.source.currentPath);
		const mark = current ? theme.fg("accent", "●") : " ";
		// bar (2) + title + space + mark (1) + time (4)
		const titleWidth = Math.max(4, width - 8);
		const time = theme.fg(selected ? "muted" : "dim", col(ago(session.modified), 4, "right"));
		const line = `${cursorBar(theme, selected, armed)}${col(sessionTitle(session), titleWidth)} ${mark}${time}`;
		return selected ? onSurface(theme, line, width, armed) : fit(line, width);
	}

	private narrowPreview(session: SessionInfo, width: number): string {
		const value = this.previewFor(session);
		const text = value === "loading" ? "loading…" : "error" in value ? value.error : value.user ? `You: ${oneLine(value.user)}` : "(no messages)";
		return this.theme.fg("dim", truncateToWidth(`    ${text}`, width, "…"));
	}

	private previewBox(session: SessionInfo, width: number, height: number): string[] {
		const { theme } = this;
		const border = (text: string) => theme.fg("dim", text);
		const inner = Math.max(10, width - 4);
		const meta = theme.fg("dim", ` ${ago(session.modified)} · ${session.messageCount} msgs `);
		const title = truncateToWidth(theme.bold(` ${sessionTitle(session)} `), Math.max(4, width - 5 - visibleWidth(meta)), "…");
		const fillTop = Math.max(1, width - 4 - visibleWidth(title) - visibleWidth(meta));
		const top = truncateToWidth(`${border("╭─")}${title}${border("─".repeat(fillTop))}${meta}${border("─╮")}`, width, "");
		const cwd = truncateToWidth(theme.fg("muted", ` ${cwdTail(session.cwd)} `), Math.max(4, width - 4), "…");
		const fillBottom = Math.max(1, width - 3 - visibleWidth(cwd));
		const bottom = truncateToWidth(`${border("╰─")}${cwd}${border("─".repeat(fillBottom))}${border("╯")}`, width, "");
		const rows = Math.max(1, height - 2);
		const content = this.previewLines(session, inner, rows);
		const body = Array.from({ length: rows }, (_, i) => `${border("│")} ${fit(content[i] ?? "", inner)} ${border("│")}`);
		return [top, ...body, bottom];
	}

	private previewLines(session: SessionInfo, inner: number, rows: number): string[] {
		const { theme } = this;
		const value = this.previewFor(session);
		if (value === "loading") return [theme.fg("dim", "loading…")];
		if ("error" in value) return [theme.fg("error", `cannot read: ${value.error}`)];
		if (!value.user) return [theme.fg("dim", "(no messages)")];

		const textWidth = Math.max(4, inner - LABEL_WIDTH);
		const label = (text: string) => theme.fg("accent", text.padEnd(LABEL_WIDTH));
		const indent = " ".repeat(LABEL_WIDTH);
		const lines = wrapBlock(value.user, textWidth, USER_LINES).map((line, i) => (i === 0 ? label("You") : indent) + line);
		lines.push("");
		const room = rows - lines.length;
		if (room <= 0) return lines.slice(0, rows);

		if (!value.assistant) {
			const why = value.status === "interrupted" ? "(interrupted, no reply)" : value.status === "error" ? "(error, no reply)" : "(no reply)";
			lines.push(label("AI") + theme.fg("dim", why));
			return lines;
		}
		const tag = value.status === "interrupted" ? `${theme.fg("warning", "(interrupted)")} ` : value.status === "error" ? `${theme.fg("error", "(error)")} ` : "";
		const reply = wrapBlock(tag + value.assistant, textWidth, room);
		lines.push(...reply.map((line, i) => (i === 0 ? label("AI") : indent) + line));
		return lines;
	}

	private hint(width: number): string {
		const { theme } = this;
		if (this.renaming) {
			const field = this.renaming.input.render(Math.max(10, width - 31))[0] ?? "";
			return `${theme.fg("dim", "rename ")}${field}${theme.fg("dim", "  enter save · esc cancel")}`;
		}
		if (this.searching) {
			return `${theme.fg("dim", "search")} ${this.query}${theme.inverse(" ")}${theme.fg("dim", "  enter keep · esc clear")}`;
		}
		const items = this.items();
		const selected = items[this.sel];
		if (selected && this.confirm.isArmed(selected.path)) {
			return theme.fg("error", `press x again to move "${sessionTitle(selected)}" to trash · any other key cancels`);
		}
		const scope = this.scope === "current" ? "all projects" : "this project";
		const search = this.query ? `/ search "${truncateToWidth(this.query, 24, "…")}"` : "/ search";
		const parts = ["↑↓ select", "enter resume", `tab ${scope}`, search, "r rename", "x delete", `esc ${this.query ? "clear" : "close"}`];
		// Narrow: drop keys from the front, so the way out (esc) stays readable.
		while (parts.length > 1 && visibleWidth(parts.join(" · ")) > width) parts.shift();
		return theme.fg("dim", parts.join(" · "));
	}

	// ── input ───────────────────────────────────────────────────────────────

	handleInput(data: string): void {
		if (this.renaming) {
			this.handleRename(data);
			this.host.requestRender();
			return;
		}
		if (this.searching) {
			this.handleSearch(data);
			return;
		}
		const kb = this.keys;
		const items = this.items();
		const selected = items[this.sel];
		const char = printable(data);
		const isUp = kb.matches(data, "tui.select.up");
		const isDown = kb.matches(data, "tui.select.down");
		const isDelete = char === "x";
		const wasArmed = this.confirm.cancel();
		// Armed: only the delete key goes on; every other key only cancels, except moves, which also move.
		if (wasArmed && !isDelete && !isUp && !isDown) {
			this.host.requestRender();
			return;
		}

		const page = Math.max(1, this.bodyHeight() - 1);
		if (kb.matches(data, "tui.select.cancel")) {
			if (!this.query) return this.close(undefined);
			this.setQuery("");
		} else if (char === "q") {
			return this.close(undefined);
		} else if (char === "/" || char === "、") {
			this.searching = true;
		} else if (matchesKey(data, "tab")) {
			this.scope = this.scope === "current" ? "all" : "current";
			this.top = 0;
		} else if (isUp) this.select(items, this.sel - 1);
		else if (isDown) this.select(items, this.sel + 1);
		else if (kb.matches(data, "tui.select.pageUp")) this.select(items, this.sel - page);
		else if (kb.matches(data, "tui.select.pageDown")) this.select(items, this.sel + page);
		else if (kb.matches(data, "tui.select.confirm")) {
			if (selected) return this.close({ path: selected.path, title: sessionTitle(selected) });
		} else if (isDelete) {
			if (!selected) return;
			if (samePath(selected.path, this.source.currentPath)) this.setNotice("cannot delete the current session", "error");
			else if (wasArmed || this.confirm.press(selected.path)) this.remove(selected);
		} else if (char === "r") {
			if (selected) this.startRename(selected);
		} else {
			return;
		}
		this.host.requestRender();
	}

	private handleSearch(data: string): void {
		const kb = this.keys;
		const items = this.items();
		const page = Math.max(1, this.bodyHeight() - 1);
		if (kb.matches(data, "tui.select.cancel")) {
			this.searching = false;
			if (this.query) this.setQuery("");
		} else if (kb.matches(data, "tui.select.confirm")) {
			this.searching = false;
		} else if (matchesKey(data, "backspace")) {
			if (this.query) this.setQuery([...this.query].slice(0, -1).join(""));
			else this.searching = false;
		} else if (kb.matches(data, "tui.select.up")) this.select(items, this.sel - 1);
		else if (kb.matches(data, "tui.select.down")) this.select(items, this.sel + 1);
		else if (kb.matches(data, "tui.select.pageUp")) this.select(items, this.sel - page);
		else if (kb.matches(data, "tui.select.pageDown")) this.select(items, this.sel + page);
		else {
			const paste = pasted(data);
			const text = paste !== undefined ? paste.replace(/\s+/g, " ") : printable(data);
			if (text) this.setQuery(this.query + text);
			else return;
		}
		this.host.requestRender();
	}

	private setQuery(query: string): void {
		this.query = query;
		this.sel = 0;
		this.selPath = undefined;
		this.top = 0;
	}

	private startRename(session: SessionInfo): void {
		const input = new Input();
		input.setValue(session.name ?? "");
		// Input has no public cursor setter; start editing at the end of the current name.
		(input as unknown as { cursor: number }).cursor = (session.name ?? "").length;
		input.focused = this._focused;
		this.renaming = { session, input };
	}

	private handleRename(data: string): void {
		const renaming = this.renaming;
		if (!renaming) return;
		const kb = this.keys;
		if (kb.matches(data, "tui.select.cancel")) {
			this.renaming = undefined;
		} else if (kb.matches(data, "tui.select.confirm")) {
			this.renaming = undefined;
			const name = oneLine(renaming.input.getValue());
			if (name && name !== oneLine(renaming.session.name)) this.rename(renaming.session, name);
		} else {
			renaming.input.handleInput(data);
		}
	}

	private rename(session: SessionInfo, name: string): void {
		this.actions
			.rename(session, name)
			.then(() => {
				// A new object, so search text keyed by the session object is rebuilt.
				const renamed: SessionInfo = { ...session, name };
				for (const state of this.scopes.values()) state.sessions = state.sessions.map((item) => (item.path === session.path ? renamed : item));
				this.setNotice(`renamed to ${name}`);
			})
			.catch((error: unknown) => this.setNotice(`rename failed: ${errorText(error)}`, "error"))
			.finally(() => this.host.requestRender());
	}

	private remove(session: SessionInfo): void {
		this.actions
			.remove(session)
			.then((notice) => {
				for (const state of this.scopes.values()) state.sessions = state.sessions.filter((item) => item.path !== session.path);
				this.previews.delete(session.path);
				this.setNotice(notice);
			})
			.catch((error: unknown) => this.setNotice(`delete failed: ${errorText(error)}`, "error"))
			.finally(() => this.host.requestRender());
	}

	handleMouse(event: TuiMouseEvent): { handled: true } | undefined {
		if (event.type !== "wheel" || !event.wheelDelta || this.renaming) return undefined;
		this.confirm.cancel();
		const items = this.items();
		this.select(items, this.sel + event.wheelDelta);
		this.host.requestRender();
		return { handled: true };
	}

	invalidate(): void {}

	dispose(): void {
		this.closed = true;
		clearInterval(this.ticker);
	}

	private close(result: PanelResult): void {
		if (this.closed) return;
		this.dispose();
		this.done(result);
	}
}

/** Wrap paragraphs (blank lines dropped) to `width`; past `maxLines`, cut and end the last line with "…". */
export function wrapBlock(text: string, width: number, maxLines: number): string[] {
	if (maxLines <= 0) return [];
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		if (!paragraph.trim()) continue;
		lines.push(...wrapTextWithAnsi(paragraph.trimEnd(), width));
		if (lines.length > maxLines) break;
	}
	if (lines.length <= maxLines) return lines;
	const kept = lines.slice(0, maxLines);
	const last = kept[maxLines - 1] ?? "";
	kept[maxLines - 1] = visibleWidth(last) < width ? `${last}…` : truncateToWidth(`${last}…`, width, "…");
	return kept;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
