# Phase 3: SBUs, Groups, Spaces and Permission Engine Implementation Plan

**Status: approved by the owner, 2026-11-24 (C1 to C5 and D1 to D21 as recommended).**

## Purpose

Create SBUs, groups and spaces, and the one place that decides who can do what in a space (1.1 to 1.4, 1.7, 10.1 to 10.3, 10.8 and SBU admin invitations from 13.3). Spaces hold no pages yet.

## Starting state, checked 2026-11-24

- Phase 2 is accepted, and CI passed on `cfa9950`, as reported by the owner.
- `permissions` holds organization permissions only. The permission matrix covers 26 operations.
- Audit rows have no `sbu_id`. Phase 1 D7 left it to this phase.
- The accepted risk register is empty. C3 of Phase 2 (admin impersonation) and DEV-001 are undecided.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | No approved feature says who creates SBUs or appoints their first admin. | **Organization admins create and rename SBUs and appoint SBU admins. SBU admins can appoint others in their SBU.** | Someone must, and SBU admins already manage their members. |
| C2 | Organization admins get no automatic content access, but C1 and organization groups (10.1) let them add themselves to an SBU or group that has it. | **Allow it, audit it as a separate self-granted access event, and notify the SBU's admins in the app and by email.** Adding yourself to a group notifies the admins of each SBU whose spaces the group can open. | `README.md` 6 allows self-granting if audited. The notice is an addition. Helping another person get access can't be told apart from normal work, but is audited. |
| C3 | 1.9 archives a leaver's personal space. The roadmap puts it in Phase 14, but the Phase 2 plan (D18) says Phase 3. | **Archive on deactivation now, and reactivate it if the person returns. Move 1.9 to Phase 3 in the roadmap.** | Otherwise a leaver's space stays open for writing by people it was shared with. Phase 14 keeps archiving SBU spaces and 1.11. |
| C4 | 10.3 says only SBU admins administer a new SBU space, but 10.2 makes administer grantable. | **SBU admins always administer their SBU's spaces, and this can't be removed. They can later grant administer to others.** | 10.3 describes the starting state. |
| C5 | Granting to people needs a way to find them, but Phase 2 D17 shows the user list only to organization admins. | **People who administer an SBU, group or space can search active users by name or email, from 2 characters, 10 results.** Others can't. | Needed for sharing. No bulk list is exposed. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Space addresses? | **`/spaces/{id}`, with names unique only within an SBU.** | Organization-wide unique names would reveal hidden spaces. IDs also survive renames and moves. |
| D2 | Who sees SBU names? | **Every active user. Members and admins of an SBU are visible only to its admins and organization admins.** | Sharing with another SBU needs its name. |
| D3 | Space permissions? | **`space.view`, `space.comment`, `space.edit`, `space.delete`, `space.export`, `space.administer`, granted separately. Any grant includes view. Administer includes all.** | 10.2. Comment stays separate from edit (6.2). |
| D4 | New SBU space? | **SBU members get view, comment and edit, as a visible grant that can be changed.** | 10.3. Delete and export are granted on purpose. |
| D5 | Sharing with another SBU? | **View only, view and comment, or view, comment and edit. Never delete, export or administer.** | 1.4. |
| D6 | Who can be granted access to an SBU space? | **The owning SBU, other SBUs (D5), organization groups, the owning SBU's groups, and any active user.** Not other SBUs' groups. | Another SBU's admins would otherwise control access to the space. |
| D7 | Company-wide spaces? | **A separate everyone grant, view only, set by a person who administers an SBU space.** Not available for personal spaces. | 1.3. |
| D8 | Personal spaces? | **Created when an account becomes active. `db:seed` creates missing ones. Only the owner administers, and administer can't be granted.** Any other permission can be shared with people, organization groups and SBUs. | 1.2 and 1.7. |
| D9 | Can organization admins see or list spaces? | **No, not even names**, unless granted access like anyone else. | `README.md` 6. Phase 14 decides what moving and deleting need. |
| D10 | How is access decided? | **One SQL definition of a user's space permissions, used for both single checks and list filters.** Missing and hidden spaces both give `not_found`; a visible space without the needed permission gives `forbidden`. | Two definitions would drift apart. Phase 4 adds page rules to it, and Phase 5 uses it unchanged. |
| D11 | Archived spaces? | **Only view and export remain, for everyone.** The owner or admins can still remove grants. | `README.md` 6. Access can still be taken away. |
| D12 | SBU groups? | **Members must belong to the SBU.** Leaving the SBU removes them from its groups. | Required for 10.8. |
| D13 | Removing someone from an SBU? | **Ends SBU and SBU group access in the same transaction and shows their remaining direct and organization group grants on that SBU's spaces, each removable.** Organization group grants are shown but managed by organization admins. | 10.8. |
| D14 | Last SBU admin? | **An SBU admin can't remove the last active admin. An organization admin can.** | Prevents accidents. An organization admin can appoint a replacement. |
| D15 | SBU admin invitations? | **The person becomes an SBU member when they accept. An address that already has an active account is added directly. Invited people join on acceptance.** | 13.3. |
| D16 | Invitation links made by SBU admins? | **An SBU admin can make or renew a link only for an invited person with no other SBU, group, role or grant.** They can never reset passwords. | Otherwise one SBU's admin could take over an account that already has another SBU's access. |
| D17 | Deactivation? | **Removes SBU admin roles and archives the personal space. Keeps SBU and group memberships and direct grants**, which have no effect until reactivation. | Matches Phase 2, where the administrator role isn't restored. The reactivation page lists what they regain. |
| D18 | Anonymizing? | **Also removes memberships and grants**, and renames the personal space to "Former user". | 13.6. The name must not remain. |
| D19 | Deleting SBUs or groups? | **Groups can be deleted, ending their access, after showing how many spaces are affected. SBUs can't be deleted.** | No approved feature covers deleting an SBU. Group deletion shows a count only, never hidden space names. |
| D20 | SBU audit? | **Add `audit_events.sbu_id`, set for every event about an SBU or its spaces and groups**, at the time of the event. | 13.7. It can't be added to append-only rows later. |
| D21 | New packages? | **None.** | Nothing needs one. |

## Tables

| Table | Purpose |
|---|---|
| `sbus` | Name, version |
| `sbu_memberships` | SBU, user, role (`member`, `admin`) |
| `groups` | Name, optional SBU (none means organization), version |
| `group_memberships` | Group, user |
| `spaces` | Type (`sbu`, `personal`), SBU or owner, name, description, status (`active`, `archived`), version |
| `space_grants` | Space, principal (user, group, SBU or everyone), permission |

- Check constraints: a space has an SBU exactly when its type is `sbu` and an owner exactly when `personal`; one personal space per owner; a grant has exactly one kind of principal; everyone grants hold view only.
- D5, D6, D8 and D12 cross tables, so they are checked in the command under a lock, and tested with simultaneous changes.

## Permissions added

- Organization: `sbus.manage`, `groups.manage`.
- SBU: `sbu.view-members`, `sbu.manage-members`, `sbu.manage-groups`, `sbu.manage-settings`, `sbu.create-space`.
- Space: D3.

## Screens

Spaces I can view (by SBU, company-wide, shared with me, mine), a space (name, description and no pages yet), create a space, space settings and access, SBU list and details (members, groups, spaces, invitations), and organization groups. Plain and accessible.

## Rules

- Every change locks the row it depends on, checks the actor in the same transaction, and writes audit with it.
- Access is never cached between requests, so removal takes effect at the next one. Phase 5 adds the notification to the collaboration process.
- Access lists show names only to people who administer the space. Another SBU's members are never shown.
- Names and descriptions are plain text. Audit holds IDs only.

## Out of scope

Pages and page restrictions (Phase 4), collaboration and `LISTEN/NOTIFY` (Phase 5), access requests and their notices (Phase 4), moving, copying, archiving and deleting SBU spaces (Phase 14), templates, search and the audit viewer.

## Tests

- **Unit:** permission implications, role mappings, sharing limits.
- **Integration:** the engine against every combination of principal, permission, status and membership, including overlapping grants; list results always equal single checks for the same data; every command's success, refusal, audit and rollback; 10.8 and group deletion ending access at once; simultaneous grant and removal, two SBU admins removing each other, and joining a group while leaving its SBU; D16 takeover attempts; organization admin without grants sees nothing; migration over Phase 2 data and personal space backfill.
- **Permission matrix:** every new operation, for organization admin, SBU admin of the owning SBU and of another, member, other SBU's member, direct grant, group grant, company-wide reader, personal owner, and the Phase 2 actors. Hidden and missing results are compared exactly.
- **Browser:** create an SBU and appoint its admin; SBU admin invites a member and creates a space; another SBU's member can't see it, then can after sharing; company-wide reading; personal space sharing; removal ending access; a non-admin refused admin pages.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 2 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] No name, description or token in audit, outbox or logs
- [ ] No secret is in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-3-Completion-Report.md`, with the same sections as before.
