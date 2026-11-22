import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";

import piSessions from "./index.js";
import { SETTINGS_CHANNEL, SETTINGS_PROTOCOL, type SettingsProvider } from "./shizuku-settings.js";

function fakePi() {
	const commands = new Map<string, { handler: unknown }>();
	const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
	const listeners = new Map<string, (data: unknown) => void>();
	const pi = {
		registerCommand: (name: string, options: { handler: unknown }) => commands.set(name, options),
		on: (event: string, handler: (event: unknown, ctx: unknown) => void) => handlers.set(event, handler),
		events: {
			on: (channel: string, handler: (data: unknown) => void) => {
				listeners.set(channel, handler);
				return () => listeners.delete(channel);
			},
		},
	} as unknown as ExtensionAPI;
	return { pi, commands, handlers, listeners };
}

describe("piSessions", () => {
	it("registers /sessions and its alias /talks with the same handler", () => {
		const { pi, commands } = fakePi();
		piSessions(pi);
		expect([...commands.keys()]).toEqual(["sessions", "talks"]);
	});

	it("answers the /shizuku settings panel with a page pointing at /sessions", () => {
		const { pi, handlers, listeners } = fakePi();
		piSessions(pi);
		handlers.get("session_start")?.({}, { sessionManager: { getSessionDir: () => "/agent/sessions/--repo--" } });

		const providers: SettingsProvider[] = [];
		listeners.get(SETTINGS_CHANNEL)?.({ protocol: SETTINGS_PROTOCOL, register: (provider: SettingsProvider) => providers.push(provider) });
		expect(providers.map((provider) => provider.id)).toEqual(["pi-sessions"]);
		const items = providers[0]!.items();
		expect(items[0]).toMatchObject({ id: "panel", kind: "command", command: "/sessions" });
		expect(items[1]).toMatchObject({ id: "sessionDir", kind: "info", value: "/agent/sessions/--repo--" });
		expect(items[2]).toMatchObject({ id: "trashDir", kind: "info" });
		expect(String((items[2] as { value: string }).value).endsWith(join("pi-sessions", "trash"))).toBe(true);

		handlers.get("session_shutdown")?.({}, {});
		expect(listeners.has(SETTINGS_CHANNEL)).toBe(false);
	});
});
