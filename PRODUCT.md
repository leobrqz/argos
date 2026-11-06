# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite, React, TypeScript, Dexie/IndexedDB, Lucide React and a local Node/Express API with Playwright Firefox; inferred from the request for a modern private web tool with live Instagram reads.

## Users

One person monitoring changes in the follower and following lists of public Instagram profiles, including their own accounts, from a single local computer.

## Product Purpose

Create dated verifications of an account's followers and following lists, then show who appeared or disappeared between verifications. Success means the user can run a verification from a handle or profile URL, inspect changes, and revisit every saved result.

## Positioning

Relationship history stays in the user's browser. The live read uses the user's own Instagram session from Firefox and a local Playwright browser; no third-party service, cloud account or publishing action is involved.

## Operating Context

The user keeps an Instagram session active in Firefox, enters a handle or profile URL in Fio, chooses a per-list limit, and waits while the local browser pages through the lists. Fio saves each verification and compares it with the previous one. The tool supports multiple profiles, public accounts, and private accounts already followed by the connected session.

## Capabilities and Constraints

- Read followers and following lists from any public Instagram profile using the connected session, up to a configurable per-list limit (default 5,000; maximum 50,000).
- Detect the Instagram session from Firefox cookies, or accept a manual `sessionid` stored locally in `data/session.json`.
- Save every verification in browser IndexedDB and compare it with the previous or another selected verification.
- Show additions, removals, current lists, verification history and partial-result warnings; export and restore a local backup.
- Distinguish a partial list caused by the chosen limit from a list limited by Instagram itself.
- Do not publish content, send messages, or perform actions on the inspected profile. Reading very large lists or reading too frequently may be temporarily rate-limited by Instagram.
- Private profiles only work when the connected account already follows them. Public lists may still be truncated by Instagram.
- Verification lists remain on the device in the browser profile; clearing browser data can erase them unless the user exports a backup. The Playwright profile and manual session file are also local.

## Product Principles

- Keep personal relationship data local.
- Make changes traceable to dated verifications.
- Describe removals as changes between lists, not as proof of a person's intent.
- Show when a list is incomplete and explain whether the user's limit or Instagram caused it.
- Make session setup and backup recovery understandable without technical setup.
