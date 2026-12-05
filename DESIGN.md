# Argos design system

## Direction

Argos is a quiet local ledger. Each verification is a dated record; current totals share one compact register, changes are grouped by relationship, and earlier lists stay reachable through history. The interface borrows the restraint of desktop tools: a graphite rail, white surfaces, one clear action per context, and no decorative metadata.

## Logo

The mark is a black square holding an off-white almond eye, three red camera-aperture irises — the center one larger — and five white rays below. The favicon and app icons use the black square; the sidebar uses the same artwork without the square at 64 px, so the eye and rays sit directly on the graphite rail. A light-surface variant with a black ring and paper interior lives in `brand/final/argos-aperture-light.svg`.

## Color

- Canvas `#f7f7f8`; surface `#ffffff`; soft surface `#fafafa`.
- Sidebar `#111214`; hover `#1a1b1e`; selected `#24262a`.
- Main ink `#17181b`; supporting ink `#404248`; quiet text `#6f7278`; faint text `#9b9da3`.
- Hairline `#e7e8ea`; stronger hairline `#d5d7db`.
- Action buttons are graphite `#1a1b1e`, not colored.
- Archive green `#2f6a4a` marks positive changes and active comparison state.
- Clay red `#b04f3c` marks removals. Sand `#faf6ee` marks partial lists and missing sessions.

Color supplements text and shape labels; it never carries the only state cue. The UI stays monochrome except for data semantics.

## Typography

DM Sans Variable is bundled with the app. Body copy is 12–13px, page titles 15px, card titles 14px, and metric values 34px. Headings use restrained negative tracking. Uppercase tracking and micro-labels are not used for decoration. Counts and dates use tabular numerals.

## Composition and interaction

- A fixed 232px graphite rail holds the brand, account selector, three work areas (Painel, Histórico, Listas) and utility actions at the bottom. On small screens it becomes a compact top band.
- The top bar shows the current page and account, with a single primary action at the right. Pages do not repeat that action.
- The overview is a metrics register followed by a changes card. The first verification explains that it becomes the reference; later verifications group additions and removals into four columns.
- History pairs two dated selects with the same change columns, then lists every verification. The lists view starts as a global analysis index sorted by recency, with profile and day filters; selecting an entry opens the searchable, virtualized register of handles.
- Perfis shows one card per monitored account: latest verification, follower and following totals with deltas, and verification count. Clicking a card switches the active profile and opens its dashboard. The account selector remains available in the rail.
- Favoritos appear as a compact list below the profile cards, can be starred from any connection list, and feed the graph even before they have their own verification. Each profile card and favorite row has a scan action that opens the verification dialog pre-filled.
- Grafo is a full-canvas force-directed view. Tracked profiles and favorites are anchors; connections settle around them with a weak cluster force and a dashed group halo. Green arrows mean “follows”, terracotta means “followed by”, and gold means mutual. The canvas supports a very wide zoom range (0.5%–12,000%), pan, node dragging, search, fit, a persisted node-scale slider (15%–400%) and a details panel. Radii adapt in screen space: anchors keep a visible minimum size, while connection dots are capped by the distance to their nearest neighbor. Tightly packed connections are laid out in a local drawing grid with extra spacing, ordered by relationship type (following, follower, mutual), without changing stored positions, so they never overlap at any zoom, including during free-mode drags. The scale slider also applies to the smallest connection dots. Anchor @ labels are always visible without hover; labels, badges and halos follow the node scale.
- **Proximidade** is an explainable 0–100 score combining mutuals, reach across monitored profiles, bridges (with a critical-bridge bonus), longevity/consistency and recent presence. The mode colors and sizes nodes, draws centrality rings around monitored profiles (the selected scope gets the strongest ring) and opens a ranking panel for the whole network or for a selected monitored profile. Clicking any node opens a **dossier** with the score breakdown, first/last seen, scan coverage, first mutual, per-anchor relationships, bridge/criticality details, a change timeline and local notes/tags, which are stored server-side and included in backups.
- **Investigate** lets the user pick two or more profiles and isolates the subgraph of shortest paths between them. It supports a **star mode** (paths from one focal profile to each other selected profile, without requiring paths among the others) and an **all-pairs mode**; the panel reports hop counts. The **Investigar** button toggles the isolated view on/off; the adjacent **chevron** opens/closes the configuration panel. The isolated view stays active with the panel closed; **Sair** restores the full graph. Outside free mode the selected profiles are pinned in a star/circle layout so paths are visible; free mode preserves stored positions. Relationship filters pause during investigation.
- **Arrasto livre** keeps the force simulation idle until a drag starts. While dragging, connections react with the same spring behavior as the normal mode, but tracked and favorited profiles stay pinned; only non-monitored nodes move. On release the dragged node stays where dropped, the reaction settles briefly and freezes. Free mode renders straight edges and preserves the grabbed point. The mode, node positions and filters persist in browser storage across navigation, reloads and hard refreshes; turning it off resumes the continuous force layout. Connection dots use a surface halo and edges a light casing so dense areas stay readable.
- **Alert flags** mark a profile for attention/danger with a red warning triangle. Flags can be toggled from the profiles page cards, lists rows and the graph details panel; the mark renders on avatars, list handles and graph nodes (top-left badge). Flags are stored in the local archive, included in backups, and are independent of favorites and archiving.
- **Varreduras** is the scheduling workspace. A sweep card shows its name, recurrence, item times, next run and last status; the editor collects the name, recurrence (once/daily/weekly with weekday chips) and profile rows with time and list limit. The page also lists recent runs with per-item before/after counts and change lists, plus webhook cards for the OpenCode and Codex receivers. The scheduler starts a run at the first item's time, waits for intermediate item times, serializes scans through the existing single-job queue, and persists runs so a restart marks in-flight executions as interrupted.
- **Atividade** is a reverse-chronological feed of relationship changes across all monitored accounts. Event types use distinct icons/tones; the header shows filterable counters, the toolbar combines handle search, account, type and a 7/30/90/all period, and the feed is grouped by day with “new since last seen” markers. A local `lastSeen` timestamp drives the unread state; the whole feed can be copied as markdown.
- **Comparar** lets the user pick 2–6 archived profiles and renders per-profile summary cards, a pairwise overlap table, a tabbed shared-audience list (followers/following/mutuals) with initials of the profiles that contain each handle, and per-profile unique audience columns. The empty state explains the selection rules; the report is copyable.
- **Comunidades** is a graph layer, not a data mutation: the server detects dense groups from the selected edges, colors node rings and same-community edges, and exposes a bottom-left legend with size, monitored count and connection count. Selecting a group dims the rest and draws a single translucent halo; the mode persists in `localStorage`.
- **Alertas** is a two-level triage board. Cards show the warning avatar, level pill, reason (or an explicit empty prompt), dossier note/tags, latest counts and edit/remove actions; the editor combines a monitored-handle datalist, level picker with descriptions, and a 500-character reason. The page count feeds the sidebar badge.
- **Radar** watches arbitrary handles outside the monitored set. Each card shows the current relation chips per monitored account, a note, pause/edit/remove actions and a change history grouped by day; “Atualizar agora” recomputes presence and can emit the `radar` webhook event. The editor accepts a free `@` plus a note.
- The **command palette** is a centered overlay opened by Ctrl+K or the sidebar search button. It lists page/action commands on an empty query and switches to grouped results (perfis, notas, alertas, radar) after a debounced search; arrow keys move, Enter runs, Esc closes, and the active row uses the accent-soft treatment.
- **Profile charts** sit on the dashboard as a card: a range segmented control (30/90/all), three delta tiles, a line chart for followers/following/mutuals and a diverging bar chart for follower churn. Both use inline SVG with accessible titles and stable colors; former handles appear as a footnote after a detected rename.
- **Identity changes** are shown in the activity page above the feed as a compact list of `@old → @new` rows with date, panel action and Instagram link; the dossier and profile chart card repeat the former handles as context.
- **Regras** is a trigger/action workspace. Cards show the trigger, scope summary, action, enabled state, trigger count and last run; the editor selects a trigger with a one-line hint, monitored-account chips, optional handles, threshold/relation, alerted-only, and an action with contextual fields (alert level/reason, webhook, note/tags, radar note). The run log lists event, result and error with idempotent execution.
- **Casos** is a case-file workspace. The list opens a detail with color/status, counts, attached profile cards, radar/alert chips, note/evidence cards, a grouped timeline of activity plus notes, and a markdown report copy. The add-item modal switches between monitored profile, radar handle, alert and free note.
- **Insights** lives as a tab inside Atividade: range selector, severity cards with title, explanation, involved handles/accounts and an “Abrir painel” action. The feed and insights share the selected period.
- **Cobertura** sits below the profiles grid: score, handle, reason (anchors/critical bridge/degree/closeness), connected anchor chips and a direct **Verificar** action.
- The graph toolbar includes an **Apenas relações** filter with global following/followers/mutual toggles. **Caminhos entre perfis** keeps bridge nodes that connect two or more monitored profiles while removing isolated one-off connections. Node details expose per-node visibility for follows, followers and mutual edges; the global filter overrides and then restores those node preferences.
- Profile cards include an archive action paired with the favorite star. Archiving is reversible and hides the profile from active lists, analyses and the graph while keeping all stored snapshots; an Arquivados view exposes the restore action.
- The primary "Nova verificação" action lives in the sidebar on desktop, directly below the brand, in muted brick red. On mobile it moves to the top bar.
- Empty states are centered text with one primary action and no illustration.
- Dialogs are focused tasks with internal scrolling and keyboard focus on open. Progress is a single indeterminate bar with live counters.
- Borders define surfaces. Elevation is reserved for dialogs. Motion is limited to dialog entry, the progress bar, and small spinners. Reduced-motion preferences remove transitions.

## Responsive and accessible behavior

Desktop keeps the rail and dense data columns. Tablet reduces the comparison columns and hides secondary deltas. Mobile turns the rail into a two-row top band, stacks metrics, collapses change groups, compresses list rows, and turns dialogs into bottom sheets. Focus rings, text labels, confirmation for account deletion, status notices, tabular counts, and reduced-motion support are part of the system.
