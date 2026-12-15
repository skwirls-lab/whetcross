import { diffDays, type LocalDate } from './dates';
import { parseReferences, rangeId } from './refs';

/** Curated verse-of-the-day references, one per day of a leap year. Rendered from the app's Bible text. */
const LIST = `
Lam 3:22-23|Ps 118:24|Prov 3:5-6|Isa 40:31|Josh 1:9|Phil 4:6-7|Matt 6:33|Rom 8:28|Ps 23:1-3|John 3:16|
Jer 29:11|Phil 4:13|2 Tim 1:7|Ps 46:1|Isa 41:10|Matt 11:28-30|Rom 12:2|Gal 2:20|Eph 2:8-9|Heb 11:1|
Ps 119:105|Prov 27:17|John 14:6|Rom 5:8|1 Cor 13:4-7|2 Cor 5:17|Gal 5:22-23|Eph 6:10-11|Phil 1:6|Col 3:23|
1 Thess 5:16-18|Heb 12:1-2|Jas 1:2-4|1 Pet 5:7|1 John 1:9|Rev 3:20|Gen 1:1|Ps 1:1-3|Ps 19:14|Ps 27:1|
Ps 34:8|Ps 37:4|Ps 51:10|Ps 56:3|Ps 91:1-2|Ps 100:4-5|Ps 103:1-3|Ps 121:1-2|Ps 139:13-14|Ps 145:18|
Prov 1:7|Prov 4:23|Prov 16:3|Prov 16:9|Prov 18:10|Prov 22:6|Eccl 3:1|Isa 9:6|Isa 26:3|Isa 53:5|
Isa 55:8-9|Mic 6:8|Hab 3:17-18|Zeph 3:17|Mal 3:10|Matt 5:14-16|Matt 6:9-13|Matt 7:7-8|Matt 22:37-39|Matt 28:19-20|
Mark 10:45|Luke 6:31|John 1:1|John 8:12|John 10:10|John 11:25-26|John 13:34-35|John 15:5|John 16:33|Acts 1:8|
Rom 1:16|Rom 3:23-24|Rom 6:23|Rom 8:1|Rom 8:38-39|Rom 10:9-10|Rom 12:1|Rom 15:13|1 Cor 10:13|1 Cor 15:58|
2 Cor 4:16-18|2 Cor 12:9|Gal 6:9|Eph 3:20-21|Eph 4:32|Phil 2:3-4|Phil 4:8|Col 3:12-14|2 Tim 3:16-17|Heb 4:12|
Heb 4:16|Heb 13:8|Jas 1:5|Jas 1:22|Jas 4:7-8|1 Pet 3:15|2 Pet 3:9|1 John 4:7-8|1 John 4:19|Rev 21:4|
Deut 6:4-5|Deut 31:6|Josh 24:15|1 Sam 16:7|2 Chr 7:14|Neh 8:10|Job 19:25|Ps 16:11|Ps 18:2|Ps 30:5|
Ps 32:8|Ps 33:4|Ps 34:18|Ps 40:1-3|Ps 42:1-2|Ps 46:10|Ps 55:22|Ps 62:1-2|Ps 63:1|Ps 73:26|
Ps 84:10-11|Ps 86:5|Ps 90:12|Ps 95:1-2|Ps 107:1|Ps 116:1-2|Ps 119:11|Ps 126:5-6|Ps 127:1|Ps 130:5|
Ps 133:1|Ps 138:8|Ps 143:8|Ps 147:3|Ps 150:6|Prov 2:6|Prov 3:9-10|Prov 10:9|Prov 11:25|Prov 12:25|
Prov 13:20|Prov 14:12|Prov 15:1|Prov 17:17|Prov 17:22|Prov 19:21|Prov 21:21|Prov 28:13|Prov 31:30|Eccl 12:13|
Isa 1:18|Isa 6:8|Isa 12:2|Isa 25:1|Isa 30:21|Isa 40:8|Isa 40:28-29|Isa 43:1-2|Isa 43:18-19|Isa 46:4|
Isa 54:10|Isa 55:6-7|Isa 58:11|Isa 61:1|Jer 17:7-8|Jer 31:3|Jer 33:3|Lam 3:25-26|Ezek 36:26|Dan 3:17-18|
Hos 6:3|Joel 2:13|Amos 5:24|Jonah 2:2|Nah 1:7|Hab 2:14|Zech 4:6|Matt 4:4|Matt 5:3-6|Matt 5:7-10|
Matt 5:44|Matt 6:19-21|Matt 6:25-26|Matt 6:34|Matt 7:12|Matt 7:24-25|Matt 10:29-31|Matt 16:24-25|Matt 18:20|Matt 19:26|
Mark 8:36|Mark 9:23|Mark 11:24|Mark 12:30|Luke 1:37|Luke 2:10-11|Luke 9:23|Luke 11:9-10|Luke 12:32|Luke 19:10|
John 1:12|John 1:14|John 4:13-14|John 5:24|John 6:35|John 8:31-32|John 10:27-28|John 14:1-3|John 14:27|John 15:12-13|
John 17:17|John 20:29|Acts 2:38|Acts 4:12|Acts 16:31|Acts 17:27-28|Acts 20:35|Rom 5:1-2|Rom 5:3-5|Rom 8:18|
Rom 8:26|Rom 8:31-32|Rom 8:37|Rom 11:33|Rom 12:9-10|Rom 12:12|Rom 12:21|Rom 13:8|Rom 14:8|Rom 15:4|
1 Cor 1:18|1 Cor 2:9|1 Cor 6:19-20|1 Cor 10:31|1 Cor 13:13|1 Cor 15:3-4|1 Cor 15:57|1 Cor 16:13-14|2 Cor 1:3-4|2 Cor 3:17-18|
2 Cor 5:7|2 Cor 5:21|2 Cor 9:7-8|2 Cor 10:5|Gal 3:28|Gal 5:1|Gal 5:13|Gal 6:2|Eph 1:3|Eph 2:10|
Eph 3:16-19|Eph 4:2-3|Eph 4:29|Eph 5:1-2|Eph 5:15-16|Eph 6:18|Phil 1:21|Phil 2:5-8|Phil 2:13|Phil 3:13-14|
Phil 4:4-5|Phil 4:11-12|Phil 4:19|Col 1:15-17|Col 2:6-7|Col 3:1-2|Col 3:15-17|Col 4:2|Col 4:5-6|1 Thess 4:16-17|
1 Thess 5:11|2 Thess 3:3|1 Tim 4:12|1 Tim 6:6-8|1 Tim 6:12|2 Tim 2:15|2 Tim 4:7-8|Titus 2:11-12|Titus 3:5|Heb 10:23-25|
Heb 11:6|Heb 12:11|Heb 13:5-6|Heb 13:15-16|Jas 1:12|Jas 1:17|Jas 1:19-20|Jas 3:17|Jas 5:16|1 Pet 1:3|
1 Pet 2:9|1 Pet 2:24|1 Pet 4:8|1 Pet 5:6|1 Pet 5:8-9|2 Pet 1:3-4|2 Pet 3:18|1 John 2:15-17|1 John 3:1|1 John 3:18|
1 John 4:4|1 John 4:10-11|1 John 5:14-15|Jude 24-25|Rev 1:8|Rev 4:11|Rev 7:12|Rev 21:5|Rev 22:12-13|Rev 22:20-21|
Gen 1:27|Gen 12:2-3|Gen 28:15|Gen 50:20|Exod 14:14|Exod 15:2|Exod 20:2-3|Exod 33:14|Lev 19:18|Num 6:24-26|
Deut 7:9|Deut 8:3|Deut 30:19-20|Deut 33:27|Ruth 1:16|1 Sam 2:2|1 Sam 12:24|2 Sam 22:31|1 Kgs 8:23|1 Chr 16:11|
1 Chr 16:34|1 Chr 29:11|2 Chr 16:9|2 Chr 20:15|Ezra 7:10|Neh 1:5|Esth 4:14|Job 1:21|Job 23:10|Job 42:2|
Ps 3:3|Ps 4:8|Ps 5:3|Ps 8:3-4|Ps 9:9-10|Ps 13:5-6|Ps 16:8|Ps 20:7|Ps 25:4-5|Ps 28:7|
Ps 29:11|Ps 31:24|Ps 36:5-7|Ps 37:5|Ps 37:23-24|Ps 68:19
`.replace(/\s+/g, ' ').trim().split('|').map((s) => s.trim()).filter(Boolean);

/** Range ids, validated at module load so a typo fails tests rather than a user's morning. */
export const VERSE_OF_DAY: readonly string[] = LIST.map((s) => {
  const r = parseReferences(s);
  if (!r || r.length !== 1) throw new Error(`Invalid verse-of-the-day reference: ${s}`);
  return rangeId(r[0]!);
});

export function verseOfDay(date: LocalDate): string {
  const dayOfYear = diffDays(`${date.slice(0, 4)}-01-01`, date);
  return VERSE_OF_DAY[dayOfYear % VERSE_OF_DAY.length]!;
}
