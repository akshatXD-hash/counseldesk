# KCET / KEA Policy Assumptions

Fill this from the **official** UGCET information bulletin, seat matrix and seat allotment
rules for the target year. Coaching sites and news articles are not primary sources.

When an item is confirmed:

1. fill the "Official source says" and "Source" columns,
2. change the status,
3. update the roster/rules data and add a scenario fixture that proves it,
4. update the matching row in `decision-log.md`.

| #   | Item / question                                                                               | Official source says | Source (title, year, page/section) | Status                            | Consequence for E3                                               |
| --- | --------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------- | --------------------------------- | ---------------------------------------------------------------- |
| P1  | Complete list of seat codes and their meanings                                                | _to fill_            |                                    | OPEN                              | Becomes the roster; pools using an unknown code are rejected     |
| P2  | Roster order (which seat code is tried first within one preference)                           | _to fill_            |                                    | OPEN                              | Reorder `ruleSet.roster`; no code change                         |
| P3  | Which candidate facts qualify for each code (GM, GMK, GMR, category, H/KK, special)           | _to fill_            |                                    | OPEN                              | Becomes each roster entry's `requires`                           |
| P4  | Can reserved-category candidates take GM seats on merit first?                                | _to fill_            |                                    | PROVISIONAL (fixtures assume yes) | Roster position of GM                                            |
| P5  | Rural / Kannada-medium / 371(J) region: eligibility and interaction with categories           | _to fill_            |                                    | OPEN                              | `requires` keys `rural`, `kannadaMedium`, `region`               |
| P6  | Special categories (Defence, NCC, Sports, PWD, etc.): seats, eligibility, phase order         | _to fill_            |                                    | OPEN                              | May need a phases feature (D22)                                  |
| P7  | Supernumerary seats                                                                           | _to fill_            |                                    | OPEN                              | Likely separate pools; confirm                                   |
| P8  | Conversion of unfilled reserved seats to GM: when and how                                     | _to fill_            |                                    | OPEN                              | Not implemented (D22)                                            |
| P9  | Equal-rank tie-break rules                                                                    | _to fill_            |                                    | PROVISIONAL (age, then lots)      | D7; engine stops on an unresolved tie                            |
| P10 | Choice 1–4 meanings and their mapping to E3 inputs                                            | _to fill_            |                                    | PROVISIONAL                       | Adapter maps to `status`, `currentHolding`, `upgradeRequested`   |
| P11 | Is the held seat the implicit last option during upgrade?                                     | _to fill_            |                                    | PROVISIONAL                       | D16                                                              |
| P12 | Can a vacancy released mid-run be claimed by earlier-ranked candidates? (one pass or several) | _to fill_            |                                    | PROVISIONAL (one pass)            | D5                                                               |
| P13 | Treatment of unverified claims                                                                | _to fill_            |                                    | PROVISIONAL (treated as absent)   | D9; adapter removes them                                         |
| P14 | Round-specific preference and upgrade rules (round 1, 2, extended)                            | _to fill_            |                                    | OPEN                              | Adapter decides who enters each round                            |
| P15 | Withdrawal: when is the seat cancelled and released?                                          | _to fill_            |                                    | OPEN                              | D18; E1 owns release                                             |
| P16 | Any age or other eligibility gate at allotment time                                           | _to fill_            |                                    | OPEN                              | Would be a new `requires` key; currently rejected as unsupported |
