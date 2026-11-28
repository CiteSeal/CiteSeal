# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

The public website (citeseal.org) is built with Astro, in `site/`. It has several marketing pages and publishes the
user manual from `docs/manual/`. The product itself is an Electron desktop app (`src/`) with an optional workspace
server (`server/`).

## Users

Legal and investigations teams: lawyers, paralegals, investigators and compliance reviewers who run document
reviews and must be able to stand behind every quotation. They are the primary audience of the website. People who
set the app up for a team and run its server are a secondary audience.

## Product Purpose

CiteSeal is a desktop app in which a team creates review projects, points them at folders on the computer or in
Dropbox, OneDrive or Box, and has an AI assistant read the documents and propose findings with verbatim citations.
A person confirms or rejects each finding. The website exists to explain this and to collect requests for early
access; there is no installer yet.

## Positioning

Every quotation in a finding is checked word for word against the stored document, every document is hashed on
acquisition and re-checked, every read is written to an audit log, and the app has no way to write to the user's
files. The AI proposes; people decide.

## Operating Context

Document reviews over mixed material: PDFs, Word files, emails, photographs, scans, screen recordings. Teams choose
their own model endpoint (Claude, any OpenAI-compatible endpoint, or a model on the same computer) and are
responsible for that endpoint's data handling.

## Capabilities and Constraints

- Confirmed capabilities and limits are those in `README.md` and `docs/manual/`. The website must not claim more.
- No released installer yet; the app runs from source (CI packages unsigned builds). Licensed AGPL-3.0. No pricing
  or hosted service has been decided.
- Known limits must be stated plainly on the site (see `docs/manual/08-limits-and-troubleshooting.md`).

## Brand Commitments

Name, mark, colours and wordmark are in `docs/brand/README.md`: ink blue `#1f3a5f`, sky `#86aee0`, paper
`#f6f5f2`, night `#1b1b1a`; wordmark in Iowan Old Style with "Seal" in bold. Green and amber carry meaning
(private/confirmed, public/proposed), not brand.

## Evidence on Hand

- App screenshots, light and dark, in `docs/screens/citeseal/`.
- The user manual in `docs/manual/`.
- No customers, testimonials, benchmarks, certifications or press. Do not invent any.

## Product Principles

1. Say only what the app verifies; label everything else as the model's proposal.
2. Never change a user's files.
3. State limits as plainly as capabilities.
4. The team chooses where document content goes.
