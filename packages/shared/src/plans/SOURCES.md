# Reading schedule sources

`mcheyne.json` and `chronological.json` are each a JSON array of 365 days. A day is an array of reading
strings: a whole chapter `BOOK.CHAPTER` (`GEN.1`) or a verse span inside one chapter
`BOOK.CHAPTER.VERSE-BOOK.CHAPTER.VERSE` (`PSA.119.1-PSA.119.24`). Books are USFM codes and verse numbers
follow the KJV versification in `../versification.gen.json`. `schedules.test.ts` checks both files.

Both files were converted by script from files downloaded on 2026-12-15. Nothing was typed in by hand. A
source reading that spans several chapters ("Genesis 9, 10", "Genesis 1:1-3:24") becomes one string per
chapter; a span that covers a whole chapter is written as the chapter id.

## mcheyne.json — Robert Murray M'Cheyne's calendar (1842)

- Source: <https://raw.githubusercontent.com/emacsnano/m-cheyne-bible-plan/main/mcheyne-data.js>
  (repository `emacsnano/m-cheyne-bible-plan`, file `mcheyne-data.js`, `window.MCHEYNE_PLAN`).
- Status: downloaded and converted, with one correction (below). The upstream file does not say which printed
  edition it was transcribed from, so it has not been compared with a printed copy of the calendar.
- Order inside a day is the source's: Family 1, Family 2, Secret 1, Secret 2. Day 1 is January 1; the
  calendar has no February 29.
- Result: every Old Testament chapter outside Psalms once; every New Testament chapter and every Psalm
  twice. Chapters split by verse: Exodus 12, Deuteronomy 28, Joshua 6, Judges 11, 2 Chronicles 6,
  Isaiah 9 and 10, Zechariah 13, Luke 1 (both passes), Psalm 78 (both passes), Psalm 119 (both passes).

Correction:

| Day | Source | Checked in | Why |
| --- | --- | --- | --- |
| 131 (May 11) | `Isaiah 9:7-21, 10:1-4` | Isaiah 9:8-21, 10:1-4 | Day 130 is `Isaiah 8, 9:1-7`, so the source read Isaiah 9:7 twice. M'Cheyne's calendar divides the passage at 9:7 / 9:8. |

Cross-check: a second, independent transcription,
<https://raw.githubusercontent.com/khornberg/readingplans/master/mcheyne.json>, was also downloaded. It was
not used, because from day 216 onward its fourth column departs from the published calendar (it reads Luke
and John before the second pass of Psalms and ends the year on Psalm 150, where the calendar ends on
John 21) and it drops most of the verse splits. For days 1-215 the two files give identical readings except
on the days where the first file splits a chapter by verse and the second gives it whole (days 59-60,
130-132, 173-174, 184-185, 208-209), and on days 144-145, where the second divides Psalm 78 at verse 39/40
instead of 37/38.

## chronological.json — One Year Chronological

- Source: <https://raw.githubusercontent.com/khornberg/readingplans/master/oneyearchronological.json>
  (repository `khornberg/readingplans`, field `data2`). The file names its own origin as
  "One Year Chronological", www.oneyearbibleonline.com, and the repository README says its plans were
  transformed from `devkardia/bibleplan`.
- Status: downloaded and converted, with the corrections below. Not compared with the printed
  *One Year Chronological Bible*.
- This plan rearranges the text at verse level (for example Kings interleaved with Chronicles and the four
  Gospels harmonised), so many chapters are split across days: 1,756 reading strings, between 1 and 18 a day.
- Result: every verse of all 1,189 chapters exactly once.

Corrections:

1. Versification. The source numbers verses as a modern translation does; two readings were mapped to KJV
   numbering:
   - Day 359: `3John 1:1-15` became 3 John 1-14 (the KJV joins verse 15 to verse 14).
   - Day 335: `2Corinthians 11:1-13:13` became 2 Corinthians 11:1-13:14 (the KJV chapter has 14 verses).
2. Missing chapter. 2 Chronicles 15 appears nowhere in the source (day 160 ends with
   `2Chronicles 14:9-15` and day 161 starts 2 Chronicles at 16:1). `2CH.15` was added at the end of day 160,
   directly after 2 Chronicles 14:9-15. That position is our choice, not the source's.
3. Verses listed twice. Where the source lists a verse twice, the first occurrence in plan order was kept and
   the verse was removed from the later reading. Most of these are single verses that the plan divides into
   two halves (a/b), which this format cannot express.

   | Day | Source reading | Removed from it | First read on day |
   | --- | --- | --- | --- |
   | 112 | `1Chronicles 3:4` | 3:4 (reading dropped) | 110 |
   | 113 | `2Samuel 6:12-16` | 6:12 | 113 |
   | 113 | `2Samuel 6:19-23` | 6:19 | 113 |
   | 160 | `2Chronicles 12:13-16` | 12:13-14 | 160 |
   | 234 | `2Kings 24:20-25:2` | 24:20 | 226 |
   | 234 | `Jeremiah 52:3-5` | 52:3 | 226 |
   | 245 | `1Chronicles 6:3` | 6:3 (reading dropped) | 32 |
   | 252 | `1Chronicles 3:19-24` | 3:19 | 251 |
   | 257 | `Ezra 6:14-22` | 6:14 | 255 |
   | 264 | `1Chronicles 9:1-34` | 9:1 | 246 |
   | 265 | `Nehemiah 5:14-19` | 5:14-19 (reading dropped) | 261 |
   | 272 | `Luke 3:23` | 3:23 (reading dropped) | 267 |
   | 286 | `Luke 9:43-45` | 9:43 | 286 |
   | 310 | `Mark 16:12-13` | 16:12-13 (reading dropped) | 309 |
   | 314 | `Acts 8:1-9:43` | 8:1 | 313 |

   Two of these are more than a half-verse: Nehemiah 5:14-19 is inside the source's `Nehemiah 3:1-7:3` on
   day 261 and listed again on day 265, and Mark 16:12-13 is inside `Mark 16:9-13` on day 309 and listed again
   on day 310. In both cases the earlier, in-sequence reading was kept.

No exception list is needed in the test: after these corrections both schedules meet the coverage rules
exactly.
