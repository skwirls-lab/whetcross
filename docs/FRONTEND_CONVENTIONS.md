# Front-end conventions

How screens in `apps/web/src` are written. Read this before adding a screen.

## Layout of a screen

```tsx
export default function ThingPage() {
  return (
    <>
      <PageHeader title="Thing" back />          {/* from @/components/Layout; `back` = true or a path */}
      <Page>…content…</Page>                      {/* centred column, max-w-3xl */}
    </>
  );
}
```

- Routes are declared in `App.tsx`; pages are default exports under `features/<area>/`.
- Use the building blocks in `@/components/ui` (Button, Card, Field, Input, Textarea, Select, Toggle, Chip, Avatar,
  EmojiBadge, EmptyState, SectionTitle, Tabs, Sheet, ProgressBar, Menu, PageSpinner, toast, toastError, timeAgo, cx)
  rather than new one-off markup. `Sheet` is the dialog/bottom sheet. `Tabs` keeps its value in component state;
  mirror it to `?tab=` when a link needs to open a specific tab.
- Colours come from theme tokens only (Tailwind classes `bg-paper bg-surface bg-raised text-ink text-muted
  border-line bg-accent text-accent-ink bg-accent-soft text-accent text-gold text-good text-danger`). Never hard-code
  a colour; light, sepia, and dark themes all have to work. Group/plan colours use `tone-<color>` with `tone-bg`,
  `tone-fg`, `tone-solid` (see `index.css`); `EmojiBadge` does this for you.
- Scripture is never typed into the UI. Show it with `<Passage refId="JHN.3.16-JHN.3.18" />` or link with
  `<RefChip refId=… />` / `readerLink(refId)` from `@/components/Passage`. Free text that may contain references
  renders through `LinkedText` from `@/features/social/PostCard`.

## Data

- Who is signed in: `useSession((s) => s.user | s.profile | s.settings | s.memberIndex | s.admin)`.
- Live reads: `useDoc(ref)`, `useQuery(query, key)` from `@/lib/hooks` (`undefined` = loading, `null`/`[]` = nothing
  or not allowed); `useDocs(paths)`, `useMyGroups()`, `useProfile(uid)`, `useFeedEntries(path)`, `tsMillis(ts)` from
  `@/lib/data`.
- Anything with an invariant goes through the backend: `await call('actionName', data)` from `@/lib/firebase`.
  Action names and their input shapes are the `action('name', zodSchema, …)` registrations in `functions/src/*.ts`.
  The assistant is `call('aiAssistant', …)`. Wrap calls in try/catch and show `toastError(errorMessage(e))`.
- Direct Firestore writes are allowed only where `firestore.rules` allows them (annotations, prayer list, devices,
  comments, reactions, sessions, settings, marking notifications read, marking milestones seen). A list query must be
  one the rules can prove safe; when in doubt read through an index collection or a callable.
- Posts: `Feed`, `PostCard`, `Comments`, `AudiencePicker`, `openShare(...)`, `openReport(...)` in `features/social`.
- Logging time: `openQuickLog(draft)` from `features/sessions/quickLogStore`.

## Tone and accessibility

- Calm, warm, plain words. No guilt, no leaderboards, no ranking of people. Group screens show counts, never who,
  except the Accountability section of a group with open accountability on (`features/groups/Accountability.tsx`),
  which shows each member's days neutrally: no ranking, no totals compared, no shaming copy for a missed day.
- Every control has a visible label or an `aria-label`; everything works from the keyboard; tap targets are at least
  36px; honour reduced motion (no decorative animation beyond what `index.css` provides).
- Empty states say what the screen is for and offer the next step.
