# Market rules checklist

> Milestone 6, requirement NFR-PRIV-3 and NFR-PRIV-5 (PRD v2.2, section 13.6). Written 2026-12-17 by WS-SEC from the PRD and the code. **This is not legal advice.** Any launch in a market, above all in the EU, needs review by a qualified lawyer (open question D3, D4, D9).
> The product prepares drafts and records what a person did. It sends no message (rules S3, S18, S19). The customer sends, so most duties are the customer's. This page says what the product enforces and what the customer must do.
> Legend: **ENFORCED** = the product does it and a test or scan proves it. **WARNED** = the product shows a warning or a reminder. **CUSTOMER** = the customer's duty, the product cannot do it. **OPEN** = not decided or not built.

## UK: PECR and UK GDPR

| Rule | Product | Duty |
|------|---------|------|
| Email to companies (corporate subscribers) needs no consent; sole traders are treated as individuals | WARNED: a record that looks like a sole trader or a free-mail domain goes to `ON_HOLD` with `PERSONAL_DATA_RISK`; nothing runs until a reviewer releases it | CUSTOMER: decide, per record, whether the recipient is a corporate subscriber |
| Identify the sender; offer an opt-out | WARNED: the footer of every approved draft reminds the sender of identity and opt-out | CUSTOMER: put the real identity and a working opt-out line in the message |
| Lawful basis (legitimate interests) needs a written three-part test | OPEN: the product does not write it (open question D9) | CUSTOMER: write and keep the assessment before using named work addresses |
| Right to object to direct marketing is absolute | ENFORCED: Objection in the erase route removes the contact and suppresses the company; the suppression list blocks imports and research (tests in `M6-privacy`) | CUSTOMER: honour the objection in every other system too |
| Access, deletion within one month | ENFORCED for deletion (erase route); access is manual today (issue M6-I05) | CUSTOMER: answer the person within 30 days (see the data-subject runbook) |
| Data minimization: company level, role-level contacts | ENFORCED: research is company level; contacts are saved by the customer or found by Autopilot's people search only when switched on | CUSTOMER: save only the people needed |
| Processors have a contract | OPEN: see the processor register | OWNER: review the terms |

## US: CAN-SPAM (applies to B2B email)

| Rule | Product | Duty |
|------|---------|------|
| Accurate sender details, no misleading subject | WARNED: the footer reminder; drafts must cite facts and pass the draft rules | CUSTOMER: send from a real identity with a true subject |
| A postal address in the message | WARNED (reminder) | CUSTOMER: add the address |
| A working opt-out honoured within 10 business days | ENFORCED on our side: the suppression list blocks future import and research; a reply that is an unsubscribe or complaint stops the contact (CR-018) | CUSTOMER: record the opt-out in the product the same day and keep honouring it |
| Responsibility stays with the sender even if someone else sends | Not applicable | CUSTOMER |

## Germany: UWG section 7

| Rule | Product | Duty |
|------|---------|------|
| Advertising email needs prior express consent, including B2B | ENFORCED: for a company in Germany, Approve stays disabled until the reviewer confirms that prior consent exists (the confirmation is recorded with who and when). Founder decision F5 may turn this into a full block (open question D3) | CUSTOMER: keep the proof of consent; a business address shown on a website is not consent |
| LinkedIn or phone advertising has its own limits | Not decided | CUSTOMER and legal advice |
| The consent gate cannot be skipped by Autopilot | ENFORCED: the Autopilot never approves a draft for a company in Germany (database guard and gate, tests of CR-018) | None |

## Other EU countries

| Rule | Product | Duty |
|------|---------|------|
| Rules differ by country | ENFORCED: a country not yet researched goes on automatic hold `REGION_RULES_UNKNOWN`; the reviewer is warned | CUSTOMER: take local advice before using a country |

## India: DPDP Act

| Rule | Product | Duty |
|------|---------|------|
| Notice, consent and rights provisions reported to start around 13 May 2027 (to confirm, question D4) | OPEN: erase and objection routes cover deletion and "stop"; no notice or consent record yet | OWNER: check the Gazette date; CUSTOMER: follow TRAI rules for some channels until then |
| Business contacts' personal data is likely in scope | WARNED in this checklist only | CUSTOMER |

## California: CCPA and CPRA (NFR-PRIV-5)

| Rule | Product | Duty |
|------|---------|------|
| The pilot is unlikely to meet the thresholds; the same access, deletion and opt-out mechanisms cover it | ENFORCED for deletion and opt-out (erase and suppression); access is manual | OWNER: legal review before a US launch |
| Do not sell or share personal data | ENFORCED: the product sells and shares nothing; processors are listed in the register | OWNER: keep the register current |

## Across all markets

| Rule | Product | Duty |
|------|---------|------|
| Retention limits | ENFORCED by the retention job (see the retention runbook) | OWNER: keep the periods true to the privacy notice |
| Audit trail of who did what | ENFORCED: append-only audit log, Admin only, no personal data in a row | CUSTOMER: review it on a routine |
| Data-subject requests within 30 days | Tools exist (erase route, suppression list); the process is the customer's | CUSTOMER: follow the runbook |
| Cancelling and leaving | ENFORCED: read-only for 30 days with export, then deletion except a record | CUSTOMER: export first |
| Security of the account | ENFORCED: roles, per-organization isolation, scans S1 to S32 | CUSTOMER: protect sign-ins |

## Before each pilot or new market

- [ ] A lawyer has read this page and the PRD section 13.6 for the market.
- [ ] The processor register has no OPEN row for the pilot, or the owner signed an exception.
- [ ] The privacy notice and the retention table shown to customers match the retention runbook.
- [ ] The customer terms say that the customer sends, and that the customer owns the lawful basis and the opt-out.
- [ ] Open questions D3, D4, D5 and D9 of the PRD each have an answer.
