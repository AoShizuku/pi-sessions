// The pi-sessions page of the /shizuku settings panel. Sessions are data with their own panel: the page points
// at /sessions and shows where sessions and deleted sessions are kept.

import type { SettingItem, SettingsProvider } from "./shizuku-settings.js";

export function createSettingsProvider(trashDir: string, sessionDir: () => string | undefined): SettingsProvider {
	return {
		id: "pi-sessions",
		title: "pi-sessions",
		description: "Session browser with a last-turn preview",
		items(): SettingItem[] {
			return [
				{
					id: "panel",
					kind: "command",
					label: "Session browser",
					description: "Search, resume, rename and delete sessions (/talks is the same panel).",
					command: "/sessions",
				},
				{
					id: "sessionDir",
					kind: "info",
					label: "Sessions of this project",
					value: sessionDir() ?? "not resolved yet",
				},
				{
					id: "trashDir",
					kind: "info",
					label: "Trash",
					description: "Deleted sessions are moved here, not erased.",
					value: trashDir,
				},
			];
		},
		set: (id) => ({ ok: false, error: `${id} is read-only` }),
	};
}
