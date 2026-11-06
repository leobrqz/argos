# Fio design system

## Direction

Fio is a personal connection ledger. The interface treats each verification as a dated record: current totals sit together in a compact register, changes are grouped by relationship, and earlier lists remain reachable through the timeline. The archive metaphor comes from the user's need to retain and compare actual snapshots; it does not imply publishing or interacting with profiles.

## Color

- Canvas `#f4f5f0`; paper `#fbfcf8`; raised paper `#ffffff`.
- Main ink `#1d2a23`; supporting ink `#3c4b41`; quiet text `#758078`.
- Sidebar forest `#1b2922`, with `#25352c` for its selected navigation state.
- Archive green `#50795d`; deep action green `#31583d`; pale green `#edf4ee`.
- Clay red `#a95f4b` and pale clay `#f8efeb` mark removals.
- Hairline `#e1e6df`; stronger hairline `#cfd7ce`.
- Warm sand `#fbf7ef` marks partial lists and missing sessions without competing with the clay removal state.

Use green for additions and active/archive state, clay for removals, sand for caution, and neutral ink for stored facts. Color supplements text and shape labels; it never carries the only state cue.

## Typography

DM Sans Variable is bundled with the app so the interface does not request fonts from a third party. Headings use a compact weight and restrained negative tracking. Relationship handles and counts use tabular numerals where they are compared. Uppercase tracking is reserved for nonessential navigation and archive metadata.

## Composition and interaction

- A fixed forest rail holds account selection and the three work areas. On small screens it becomes a compact top band.
- The latest verification reads as one ruled register rather than separate metric cards. Date, follower count and following count share one surface.
- Change groups are data columns separated by hairlines. The timeline is a chronological ledger; the network view is a searchable, virtualized list.
- Verification, connection, help and backup recovery use dialogs because reading a profile or entering a session needs a focused task. Dialogs support keyboard focus, Escape, explicit actions, and internal scrolling on short viewports.
- A connection card uses linked status text and a small dot so a missing session is visible without relying on color.
- Verification progress uses a single animated bar, live follower/following counters and a plain-language note that the local browser is paging through results.
- Partial-result notices explain whether the chosen limit or Instagram truncated the list, and repeat the remedy instead of showing a raw warning code.
- Borders define surfaces. Elevation is reserved for the dialog. No gradient, decorative blur, or external media is used.
- Motion is limited to dialog entry, the indeterminate verification bar, list feedback, and a small spinner while work is in progress. Reduced-motion preferences remove transitions.

## Responsive and accessible behavior

Desktop preserves the archive rail and dense comparison grid. Tablet reduces the comparison columns. Mobile turns navigation into a top band, stacks the lists and keeps verification, search, history, session setup and backup available. Focus rings, text labels, confirmation for account deletion, status notices, tabular counts, and reduced-motion support are part of the system.
