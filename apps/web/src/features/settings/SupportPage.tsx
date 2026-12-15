import { AI, BRAND, type Tier } from '@app/shared';
import { Card, SectionTitle, cx } from '@/components/ui';
import { Page, PageHeader } from '@/components/Layout';
import { tsMillis } from '@/lib/data';
import { useSession } from '@/lib/session';

const TIER_NAME: Record<Tier, string> = { free: 'Free', supporter: 'Supporter' };

/** What supporting the app will pay for, and how the two tiers differ. There is nothing to buy yet. */
export default function SupportPage() {
  const ent = useSession((s) => s.entitlement);
  const tier: Tier = ent?.tier === 'supporter' ? 'supporter' : 'free';
  const until = tier === 'supporter' && ent?.expiresAt ? new Date(tsMillis(ent.expiresAt)).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null;
  const tiers: { id: Tier; blurb: string; points: string[] }[] = [
    {
      id: 'free',
      blurb: 'Everything you need, for everyone.',
      points: ['The whole Bible reader, logging, streaks, and your Bible map', 'Groups, churches, friends, prayer, and plans', `${AI.dailyLimit.free} Bible assistant questions a day`],
    },
    {
      id: 'supporter',
      blurb: 'The same app, with more room to ask.',
      points: ['Everything in Free', `${AI.dailyLimit.supporter} Bible assistant questions a day`, 'Helps keep the app free for others'],
    },
  ];

  return (
    <>
      <PageHeader title={`Support ${BRAND.name}`} back />
      <Page className="space-y-6">
        <Card className="bg-accent-soft">
          <p className="font-semibold text-ink">Paid support is not available yet</p>
          <p className="mt-1 text-sm text-muted">There is nothing to buy today, and nothing here asks for payment. This page explains what is planned, so it is no surprise later.</p>
        </Card>

        <section>
          <SectionTitle>Your plan</SectionTitle>
          <Card>
            <p className="text-[15px] text-ink">
              You are on the <strong data-testid="current-tier">{TIER_NAME[tier]}</strong> plan{tier === 'supporter' ? ' 💛' : ''}.
            </p>
            <p className="mt-1 text-sm text-muted">
              {tier === 'supporter'
                ? `Thank you for helping keep ${BRAND.name} going.${until ? ` Your supporter plan runs until ${until}.` : ''}`
                : `You can ask the Bible assistant ${AI.dailyLimit.free} questions a day. Nothing else is limited.`}
            </p>
          </Card>
        </section>

        <section>
          <SectionTitle>What supporting will fund</SectionTitle>
          <Card>
            <p className="text-[15px] text-ink">{BRAND.name} is free, with no ads, and your reading is never sold. Running it still costs money. When support opens, it will go toward:</p>
            <ul className="mt-3 space-y-2 text-[15px] text-ink">
              {[
                ['🖥️', 'The servers that store your entries and keep groups in step'],
                ['💬', 'The Bible assistant, which costs a little every time someone asks a question'],
                ['🛠️', 'Time to fix problems and keep improving the app'],
                ['🤝', 'Keeping everything free for people who cannot give'],
              ].map(([emoji, text]) => (
                <li key={text} className="flex gap-3">
                  <span aria-hidden>{emoji}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </Card>
        </section>

        <section>
          <SectionTitle>Free and supporter</SectionTitle>
          <ul className="grid gap-2 sm:grid-cols-2" aria-label="Plans">
            {tiers.map((t) => (
              <li key={t.id} aria-label={`${TIER_NAME[t.id]} plan${t.id === tier ? ', your plan' : ''}`} className={cx('rounded-2xl border bg-surface p-4', t.id === tier ? 'border-accent' : 'border-line')}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-ink">{TIER_NAME[t.id]}</h3>
                  {t.id === tier ? <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent">Your plan</span> : t.id === 'supporter' ? <span className="rounded-full bg-raised px-2.5 py-1 text-xs font-medium text-muted">Not available yet</span> : null}
                </div>
                <p className="mt-1 text-sm text-muted">{t.blurb}</p>
                <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink">
                  {t.points.map((pt) => (
                    <li key={pt}>{pt}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted">The daily number of assistant questions is the only difference between the two. Reading, logging, groups, and prayer will always be free.</p>
        </section>
      </Page>
    </>
  );
}
