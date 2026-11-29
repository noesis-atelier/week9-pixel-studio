# ADR-0001: Adopt Tier-0 Shared Reusable CI & AAIF Governance

- **Status:** Accepted
- **Date:** 2026-11-29
- **Standard:** MADR 4.0

## Context and Problem Statement

`noesis-atelier/week9-pixel-studio` publishes static creative studio builds via `pages.yml` and requires automated Tier-0 AAIF hygiene, JSON/TOML validation, secret scanning, and workflow security auditing on every push and pull request.

## Decision Outcome

Adopt `noesis-atelier/.github` 40-char SHA-pinned reusable workflows (`_tier0-web-creative-gate.yml` and `_tier0-security-gate.yml`) via `.github/workflows/tier0-ci.yml` with top-level `permissions: {}` while preserving `pages.yml` deployment intact.
