# Bible text sources

Retrieved 2026-12-15 by `scripts/import-bible.ts`. Re-run with `npm run import:bible`.

| Translation | Source | Licence of the text |
|---|---|---|
| KJV (King James Version, 1769) | https://github.com/scrollmapper/bible_databases — `formats/json/KJV.json` | Public domain |
| ASV (American Standard Version, 1901) | same repository — `formats/json/ASV.json` | Public domain |
| BSB (Berean Standard Bible) | same repository — `formats/json/BSB.json` | Public domain (dedicated by the publisher in 2023; see https://berean.bible/licensing.htm) |
| WEB (World English Bible) | https://github.com/TehShrike/world-english-bible — `json/*.json` | Public domain (see https://ebible.org/web/copyright.htm). "World English Bible" is a trademark of eBible.org. |

Notes for the owner:

- The scrollmapper repository is MIT-licensed packaging of public-domain texts. The TehShrike repository
  marks its packaging "UNLICENSED" in package.json; the WEB text itself is public domain. The build
  environment could not reach ebible.org or berean.bible to fetch the texts or re-read the licence pages
  directly, so **confirm the two licence pages above before a wide release**.
- KJV outside the United Kingdom is public domain. In the UK it is under Crown letters patent.
- Import changes: whitespace collapsed; ASV's unclosed `[Selah` normalised to `Selah`. Nothing else is altered.
- KJV, ASV, and BSB sources carry verse text only (no paragraphs or headings). WEB includes paragraph,
  poetry-line, and heading structure, which the reader uses.
- All four use KJV verse numbering except WEB Romans 14 (26 verses) and Romans 16 (24 verses).
- Sixteen verses absent from critical-text translations (for example Acts 8:37) are empty in ASV and BSB
  and render as "omitted in this translation".
