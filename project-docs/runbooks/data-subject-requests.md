# Runbook: data-subject requests (access, deletion, objection)

> Milestone 6, requirement NFR-PRIV-4 (PRD v2.2). Written 2026-12-17 by WS-SEC. For an Admin of a customer organization and for the operator of the product. Not legal advice.
> A data-subject request is a person asking what we hold about them, asking us to delete it, or asking us to stop contacting them.
> **The deadline is 30 days** from the day the request arrives (one calendar month is the legal limit under UK GDPR; we promise 30 days).

> Screen names in this page (Erase contact, Deletion, Objection) are the design names. The screens were built in parallel with this page: check the words against the final screens before the pilot (issue M6-I07).

## Who does what

| Role | Duty |
|------|------|
| The customer (the organization that owns the data) | The controller. It decides and answers the person. The Admin runs the steps below. |
| The operator of the product (us) | The processor. We give the tools, the audit trail and help when the customer asks. We do not answer a person on the customer's behalf unless the customer asks us to. |

If the request comes to the operator directly, forward it to the customer's Admin the same day and write down the date.

## What the product holds about a person

A person is only in the product when the customer saved them as a **contact** on a company (name, LinkedIn link, how connected, the state of messages). Research is company level; the product does not collect people by itself, except when Autopilot searches for people (CR-018) and the customer has switched that on.

| Place | What it holds | Removed by the erase button |
|-------|---------------|-----------------------------|
| Saved contact | Name, profile link, connection state | Yes |
| LinkedIn tasks of that contact | Task state and result code | Yes |
| Replies of that contact | The text they wrote (kept 30 days anyway), its class | Yes |
| Drafts | Text about the company. A draft may be tied to the contact | The draft stays; the tie is removed ("unlinked") |
| Suppression list | A company domain or an address that must not be contacted | Never removed by erase. An objection adds to it |
| Audit log | Ids and counts only. It holds no name | Never removed (append-only) |

## Step 1: log the request

1. Write the date received, who asked, how they proved who they are, and the contact id. Keep it outside the product (a ticket or a sheet); do not put the person's name in the audit log.
2. Start the 30-day clock. Put the due date next to it.
3. Check identity. Ask only for what you need. If the person is not who they say, do not act.

## Step 2: find the contact

Open the company in the product and find the saved contact (LinkedIn page of the organization, or the contact list of the company). Copy the **contact id** from the address or the contact view. The erase works by id, never by name.

## Step 3: access request ("what do you hold about me?")

There is no single export button for one person in this version. Do this by hand:

1. Open the contact: name, profile link, connection state, the dates.
2. Open the replies of that contact (Replies screen) and copy them.
3. Open the company's drafts that mention the contact.
4. Ask the operator for the audit rows about the contact (ids and counts).
5. Send the person a plain-English summary within 30 days.

This gap is logged as issue M6-I05 (a one-person export) for a later release.

## Step 4: deletion request ("delete what you hold about me")

1. Sign in as an **Admin** (only an Admin may erase).
2. On the saved contact press **Erase contact**, choose **Deletion** and confirm. This calls `POST /api/privacy/erase-contact` with `{ contact_id, kind: "DELETION" }`.
3. The answer shows counts only: contact removed, tasks removed, replies removed, drafts unlinked, company suppressed (no for a deletion).
4. The audit log gets one row `CONTACT_ERASED` with ids and counts, and the kind. It holds no name.
5. If the contact is already gone the answer is "not found". That is fine: it means it was removed.
6. Tell the person it is done, within 30 days.

## Step 5: objection request ("stop contacting me")

1. Same as deletion, but choose **Objection**. The body is `{ contact_id, kind: "OBJECTION" }`.
2. This does everything a deletion does and also **suppresses the company** (its domain goes on the suppression list, the company becomes SUPPRESSED, waiting work for it stops). That is what keeps the person from being contacted again.
3. If the person gave a personal address that is not on a company domain, add that address to the suppression list yourself (Lists, Suppression, add an address).
4. Confirm to the person. An objection to direct marketing is absolute under UK GDPR: do not argue it.

## Step 6: check and close

1. Check the audit row exists (Settings, Audit log, action `CONTACT_ERASED`).
2. Check the contact no longer appears and (for an objection) the company shows as suppressed.
3. Write the closing date next to the request. Keep the request record for the customer's own records policy (the product does not keep it).

## Things the erase does not do

- It does not remove the same person from **another organization**: each organization is its own controller. A person must ask each one.
- It does not remove text the customer copied into a CSV or an email. Tell the customer to check their own copies.
- It does not remove old exports (a CSV of drafts). Drafts hold company level text, but a person may be named in a draft the customer wrote by hand. Check exports.
- It does not delete the audit log. The log holds ids, counts and dates, not a name.

## If something goes wrong

| Problem | What to do |
|---------|------------|
| The answer is "not found" and you are sure the id is right | The contact belongs to another organization or is already removed. Check you are signed in to the right organization. |
| The erase fails with a server error | Try once more. If it fails again, tell the operator with the time and the contact id (never the name). The failure is logged by kind only. |
| The organization is cancelled (read-only) | Erase is a write, so it is refused with `ORG_READ_ONLY`. Undo the cancellation first (see the cancellation runbook) or ask the operator to run the deletion. |
| The 30 days are about to end | Escalate to the owner. Answer the person with what is done and when the rest will be. |

## Evidence the product gives you

The test `tests/acceptance/M6-privacy.test.ts` (live) and the offline tests `lib/server/m6-privacy*.test.ts` show that an erase removes the contact, its tasks and replies, keeps the company and its drafts, that an objection suppresses the company, and that another organization's contact is "not found".
