# Official Karnataka college catalogue, 2026–27

Source: the user-supplied `Eng_Seat_Matrix_final (1).pdf`, 434 PDF pages,
government notification **ED 101 TEC 2026 dated 29 June 2026**.
The source SHA-256 is
`e0067aeb8e81711b6caa8dcef5f4c5a5f13d773ddff2aee34e4c6485810087d8`.
The PDF is not committed; its transcribed catalogue and provenance are in
[`karnataka-colleges-2026.json`](../backend/seeds/data/karnataka-colleges-2026.json).

## Coverage and transcription

The summary annexures on **PDF pages 3–130** supply 241 institution listings.
These resolve to **229 college/campus records**. PDF page references count from
the first file page, not the printed footer numbers. Detailed reservation and
special-category tables later in the PDF are outside this catalogue import.

| Annexure | Source grouping | Listings |
| --- | --- | ---: |
| A | Government engineering / VTU constituent colleges | 25 |
| B | Aided courses of aided engineering colleges | 8 |
| C | Private unaided colleges and unaided courses | 153 |
| D | Private unaided minority colleges | 17 |
| M | Government courses in public universities | 1 |
| O | Private universities, as grouped in the source | 31 |
| P | Deemed universities | 2 |
| Z | Government colleges with higher fees | 4 |

Names and addresses were checked against rendered institution headings, because
the PDF text layer contains OCR errors and omits some text. The C-140 heading,
Sri Taralabalu Jagadguru Institute of Technology, Ranebennur, was recovered from
the image on PDF page 91. Case, spacing and punctuation are normalized; source
spellings are retained. C-25 and C-134 have blank printed addresses, so `address`
is absent rather than invented. Location labels come from headings or addresses.
No websites, official KEA institution codes or postal codes absent from the source
have been supplied.

## College model

The existing `type` field remains GOVERNMENT/AIDED/PRIVATE, preserving existing
clients and fixtures. `institutionKind` distinguishes a college, university,
university campus or constituent college. Optional `address` and `state` hold
institution details. `autonomous`, `minorityInstitution` and `womenOnly` are set
only where the document explicitly indicates them; an absent flag means unknown.
These flags are catalogue metadata. They do not implement admission eligibility.

`matrixListings` is an embedded array. Each entry requires:

| Field | Meaning |
| --- | --- |
| entryId | Internal unique source-listing identity, e.g. KA2026_B_001 |
| sourceId | Manifest identifier KA_ED101_TEC2026 |
| academicYear | Starting year 2026, representing 2026–27 |
| annexure | A, B, C, D, M, O, P or Z |
| serialNumber | Positive integer printed in that annexure |
| pdfPage | One-based PDF page number |

An institution can have multiple funding listings, so an annexure is not a single
college-level enum. The schema rejects repeated listing IDs within a college;
a sparse unique multikey index prevents the same listing being assigned to a
different college. Colleges without source metadata remain valid.

The dataset's `source` manifest records the document hash, notification, year,
coverage counts and transcription decisions. Listing `sourceId` values reference
this checked-in manifest, not a separate MongoDB collection.

## Identity decisions

- The eight B institutions also occur in C. They retain one AIDED college record
  with both listings. The C listing describes unaided courses, not a new college.
- The four Z entries merge into their A institutions, preserving both funding
  references without doubling colleges or seats.
- RV University occurs twice as O-21 on PDF page 122. Its Nanjanagudu and Bangalore
  addresses get distinct `_1` and `_2` identifiers and separate campus records.
- Architecture/planning schools, university campuses and the Sharanbasava
  women-only unit remain distinct from separately listed related institutions.
- School of Planning and Architecture, University of Mysore is grouped in O by
  the document. Its source grouping is retained while `type` is GOVERNMENT and
  `institutionKind` is CONSTITUENT_COLLEGE.

`collegeCode` and listing `entryId` values beginning `KA2026_` are **internal
identifiers**, not official KEA counselling codes. Do not regenerate identities
from serial numbers in a later year's PDF: reconcile the existing college and
append a new source listing. If verified KEA codes are introduced later, keep
the existing ObjectIds and internal identifiers stable.

## Running the seed

```sh
npm run seed:colleges
npm run seed:colleges -- --write
```

Validation is offline. The write command uses the existing Atlas connection in
ignored `backend/.env`; it installs no database server. It validates the complete
dataset before writing, creates the necessary indexes and inserts missing
colleges in a transaction. Reruns preserve existing values and timestamps.
Conflicting college/listing identities abort the batch. An existing college with
the same internal code but different provenance requires reconciliation; the
seed does not overwrite it. No records are deleted.

Writes use the engine's academic-year lock and refuse a year with any non-DRAFT
round. Index/collection setup happens before the data transaction. The standalone
seed creates no students, branches, capacities or rounds.

`npm run seed:counselling` includes these records plus the existing two synthetic
colleges and their demo branches/seats. On a fresh database that is 231 colleges;
reruns can report fewer insertions, and unrelated existing colleges are retained.
Its demo counts are explicitly labelled in console output.

## Seat import remains separate

The source distinguishes total intake, KEA government seats, other admission
quotas, HK/RK regions, PH, special-category seats and SNQ supernumerary seats.
The detailed tables further split reservations. These counts must not be
collapsed into the demo OPEN/OBC/SC/ST/EWS pools or added together indiscriminately.

This change imports **college metadata only**. It does not populate official
Branch or SeatMatrix records, alter availability, or claim the existing allocation
rules implement the official Karnataka policy. Before official allotment, map
course identities, define the quota dimensions and eligibility rules, validate
the transcribed capacities against source totals and import them separately.

## Validation

`npm test` checks model compatibility, all 229 records, complete annexure serial
coverage, deduplication, campus separation and rejection of corrupted manifests.
`npm run test:integration` checks actual Atlas insertion, repeat runs, preservation
of existing records, listing-index uniqueness, conflict handling and started-year
protection in a randomly named temporary database. The test drops only that
temporary database at completion.
