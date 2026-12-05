# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite, React, TypeScript, Dexie (legacy migration only), Lucide React, and a local Node/Express API with SQLite and Playwright Firefox.

## Users

One person monitoring changes in the follower and following lists of public Instagram profiles, including their own accounts, from a single local computer.

## Product Purpose

Create dated verifications of an account's followers and following lists, then show who appeared or disappeared between verifications. Success means the user can run a verification from a handle or profile URL, inspect changes, and revisit every saved result.

## Positioning

Relationship history lives in a local SQLite file on the user's computer. The live read uses the user's own Instagram session from Firefox and a local Playwright browser; no third-party service, cloud account or publishing action is involved.

## Operating Context

The user keeps an Instagram session active in Firefox, enters a handle or profile URL in Argos, chooses a per-list limit, and waits while the local browser pages through the lists. Argos saves each verification to `data/argos.db` and compares it with the previous one. Restarting the server, changing the interface port or closing the browser leaves the archive intact.

## Capabilities and Constraints

- Read followers and following lists from any public Instagram profile using the connected session, up to a configurable per-list limit (default 5,000; maximum 50,000).
- Detect the Instagram session from Firefox cookies, or accept a manual `sessionid` stored locally in `data/session.json`.
- Save every verification in a local SQLite archive and compare it with the previous or another selected verification.
- Show additions, removals, current lists, verification history and partial-result warnings; export and restore a local backup.
- Provide a global analysis index ordered by recency, filterable by profile and day, with drill-down into each verification's follower and following lists.
- Provide a profiles overview listing every monitored account with its latest verification, current counts, deltas and verification count, while keeping the account selector available.
- Provide a force-directed relationship graph of monitored profiles, favorites and their followers/following, with directed, color-coded edges, automatic clustering, search, zoom, dragging and per-node details.
- Persist favorites locally, surface them on the profiles page and graph, and expose a per-profile scan action from cards and graph nodes.
- Allow any profile to be flagged with a warning triangle for attention/danger. The mark shows on avatars, list rows and graph nodes, can be toggled from profiles, lists and the graph panel, persists in the local archive and is included in backups.
- Provide **scheduled sweeps**: named routines with a recurrence (once, daily, selected weekdays) and multiple profiles, each with its own time. A sweep starts at its first item and ends after its last item; items can be run manually, paused, edited and reviewed with per-profile before/after counts and change lists. The scheduler runs inside the local server, queues items behind any active scan, and marks runs interrupted by a restart.
- Send **agent webhooks** on sweep start, item error and sweep finish. The payload carries structured run/item data plus a markdown summary; bundled OpenCode and Codex endpoints point at the local receiver (`npm run webhooks`), which stores each delivery as JSON and markdown in `data/agent-inbox`.
- Provide a **global activity feed** across every monitored profile: new/lost followers, started/stopped following and mutual transitions, with period, profile, type and handle filters, per-day grouping, unread marking and a markdown copy. Partial snapshots are skipped so the feed does not invent changes.
- Provide **side-by-side profile comparison** for 2–6 profiles: counts, fans, non-follow-backs, pairwise shared/union audiences with overlap percentages, shared audience by tab, and unique followers/following per profile. The report can be copied as markdown.
- Detect **communities** in the relationship graph and let the user color the graph by group, inspect group size/anchors, and isolate a community. The mode is visual only and persists locally.
- Provide an **alert center** that separates attention from danger, records a reason, shows dossier notes/tags and latest counts, and lets the user add, edit or remove alerts. Alert level and reason are stored in the local archive and included in backups.
- Provide a **handle radar** for any `@`, even profiles the user does not monitor: show current presence and relation in each monitored account, record appearances, disappearances and relation changes, allow pausing, and expose a `radar` webhook event.
- Offer a **Ctrl+K command palette** for navigation, quick actions and search across monitored profiles, notes, alerts and radar handles.
- Show **growth and churn charts** on each profile dashboard: followers/following/mutuals over time, entries and exits per verification, period deltas and range filters, plus former handles when a rename is detected.
- Detect **username changes** by persisting the Instagram user ID with each verification; when the same ID appears under a different handle, surface the old → new change in the activity feed, profile charts and dossier without auto-merging old data.
- Provide **automatic rules**: trigger → action with scoped accounts/handles, thresholds, alerted-only filters and alert/webhook/note/radar actions. Every event executes a rule at most once, and each run is logged with success or error.
- Provide **investigation cases** that group monitored profiles, radar handles, alerts and notes/evidence with a timeline and a copyable markdown report.
- Add an **insights engine** to the activity page: follower anomalies, coordinated entries across profiles, unfollow waves, new critical bridges and movement of alerted profiles, each with an explanation and involved handles.
- Recommend **coverage** on the profiles page: which non-monitored handles would reveal the most connections/bridges if scanned, with score, connected anchors and reason.
- Provide a **local CLI** (`argos`) over the same HTTP API: status/doctor, scans with diff and snapshot save, profiles/notes/alerts/radar, activity/compare/insights/coverage/graph/dossier, rules/cases, sweeps/webhooks, backup and raw API calls, with human tables and `--json` for agents. Destructive actions require `--yes`.
- Ship **Windows x64 releases** as a portable ZIP and a no-admin setup executable that embeds the server, UI, CLI and Node runtime, installs under `%LOCALAPPDATA%\Argos`, preserves a stable `data` directory across upgrades, and registers `argos` in the user Path. Local release scripts build, checksum and publish tag releases through the GitHub CLI.
- Archive profiles without deleting their snapshots; archived profiles disappear from active lists, comparisons and graph relations and can be restored from an archived view.
- Filter graph relationships globally with following/followers/mutual toggles and a **Caminhos entre perfis** mode that preserves bridges between two or more monitored profiles while dropping isolated connections; per-node filters remain with the global filter overriding them.
- Support a persisted free-drag mode with reactive physics only while dragging: connections respond like the normal mode, but monitored and favorited profiles stay pinned. The dragged node stays where dropped, the reaction settles and freezes, straight edges are preserved, and mode/positions/filters restore after navigation or reload. Halos and edge casings keep dense areas readable.
- Allow manually adding a private or inaccessible profile as a monitored anchor without importing lists, with a clear private/no-data warning in profile cards, overview and graph dossier; a later successful scan imports the data and clears the warning.
- Offer a very wide canvas zoom (0.5%–12,000%) and a persistent node-scale slider (15%–400%) so node sizes stay readable when looking at the whole graph or a close-up. Node radii adapt in screen space: anchors keep a visible minimum size and connection dots are capped by their nearest-neighbor distance. Tightly packed connections are spread into a local drawing grid with extra spacing, ordered by relationship type, without changing stored positions, so intermediate profiles never overlap at any zoom, including free-mode drags. The scale slider also applies to the smallest connection dots. Anchor @ labels stay visible without hover; labels, badges and halos follow the node scale.
- Provide an explainable **proximity** score (mutuals, reach, bridges, longevity, recency, critical-bridge bonus) with a heat/ranking view per network or per monitored profile, centrality rings around monitored profiles that grow with proximity, and a **dossier** for every node with score breakdown, history, relationships, bridge information, timeline and local notes/tags included in backups.
- Provide an **investigate** mode for two or more profiles: isolate the shortest-path subgraph, choose a focal profile (star) or all pairs, show hop counts, and pin the selected profiles in a star/circle layout outside free mode; free mode preserves saved positions. The Investigar button toggles the isolated view on/off, the adjacent chevron opens/closes configuration, the isolated view stays active with the panel closed, and Sair restores the full graph.
- Import a legacy browser archive automatically when the local file is empty, and accept backups from the previous app version.
- Distinguish a partial list caused by the chosen limit from a list limited by Instagram itself.
- Do not publish content, send messages, or perform actions on the inspected profile. Reading very large lists or reading too frequently may be temporarily rate-limited by Instagram.
- Private profiles only work when the connected account already follows them. Public lists may still be truncated by Instagram.
- The Playwright profile, manual session file and SQLite archive stay on the user's computer.

## Product Principles

- Keep personal relationship data local and durable.
- Make changes traceable to dated verifications.
- Describe removals as changes between lists, not as proof of a person's intent.
- Show when a list is incomplete and explain whether the user's limit or Instagram caused it.
- Keep the interface quiet: one action per context, readable type, no decorative metadata.
