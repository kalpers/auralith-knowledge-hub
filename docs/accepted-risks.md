# Accepted Technical Risks

Each entry needs owner approval and records an ID, scope, decision, controls and review triggers.

## ADMIN-001: Impersonation by an organization admin

| | |
|---|---|
| Scope | Phase 2, C3. An organization admin can make a password reset link and remove two-step sign-in, so they can sign in as a user and see that user's content. Without email they could also dismiss the user's notices. By changing the email address first, they could redirect emailed notices. |
| Decision | Accepted by the owner for v1, 2026-11-24. |
| Controls | Every step is audited. The user gets an in-app notice, and an email when email is on. A password reset keeps two-step sign-in and ends the user's sessions. Emailed and admin links work once and expire. |
| Review triggers | SSO, the audit viewer (Phase 17), any new admin action on accounts, or a report of misuse. |

## TITLE-001: A refused title can reveal a hidden page

| | |
|---|---|
| Scope | Phase 4, C2. Titles are unique in a space (2.6, 2.12), so refusing one tells the person that a page has it, even a page they can't view. |
| Decision | Accepted by the owner, 2026-11-24. |
| Controls | Only people who can create or rename pages in the space can see a refusal, one guess at a time. The message says only that the title can't be used. |
| Review triggers | A change to 2.6 or 2.12, or a need to keep page titles secret from other editors of a space. |
