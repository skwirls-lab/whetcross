import { useState } from 'react';
import { Button, Card, toast, toastError } from '@/components/ui';
import { errorMessage } from '@/lib/firebase';
import { PUSH_HELP, enablePush, pushState, type PushState } from '@/lib/push';
import { useSession } from '@/lib/session';

const DISMISSED_KEY = 'app.pushCard.dismissed';

/**
 * Offers to turn on notifications for this device. Shown wherever they are off but could be on: without it a reminder
 * can be "on" in settings while nothing ever reaches the phone. The browser is asked only when the button is tapped.
 * On Home it can be put away for good; at the end of onboarding it goes with the screen.
 */
export function PushCard({ dismissible }: { dismissible?: boolean }) {
  const uid = useSession((s) => s.user?.uid);
  const [state, setState] = useState<PushState>(() => pushState());
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(() => Boolean(dismissible) && localStorage.getItem(DISMISSED_KEY) === '1');
  // Where it started decides whether this shows at all; what happened after a tap is then said in place.
  const [offered] = useState(state === 'off');
  if (!uid || hidden || !offered || (dismissible && state === 'on')) return null;

  const turnOn = async () => {
    setBusy(true);
    try {
      const s = await enablePush(uid);
      setState(s);
      if (s === 'on') toast('Notifications are on for this device.');
    } catch (e) {
      toastError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (state === 'on') return <Card className="mt-4 text-sm text-good">Notifications are on for this device.</Card>;
  return (
    <Card className="mt-4" role="region" aria-label="Notifications">
      <p className="font-medium text-ink">Turn on notifications</p>
      <p className="mt-1 text-sm text-muted">Get your daily reminder, and know when someone encourages you or your group asks a question. You choose which in Settings.</p>
      {state !== 'off' && <p role="status" className="mt-2 text-sm text-ink">{PUSH_HELP[state]}</p>}
      <div className="mt-3 flex gap-2">
        {state === 'off' && <Button busy={busy} onClick={turnOn}>Turn on</Button>}
        {dismissible && (
          <Button
            variant="ghost"
            onClick={() => {
              localStorage.setItem(DISMISSED_KEY, '1');
              setHidden(true);
            }}
          >
            {state === 'off' ? 'Not now' : 'Close'}
          </Button>
        )}
      </div>
    </Card>
  );
}
