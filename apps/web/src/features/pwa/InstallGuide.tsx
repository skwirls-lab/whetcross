import { BRAND } from '@app/shared';
import { Button, Card } from '@/components/ui';
import { isIOS, useInstall } from './install';

/** Install prompt where the browser offers one; step-by-step guidance on iPhone and iPad. */
export function InstallGuide({ compact }: { compact?: boolean }) {
  const { prompt, installed } = useInstall();
  if (installed) return compact ? null : <Card className="mt-4 text-sm text-good">{BRAND.name} is installed on this device.</Card>;
  if (prompt)
    return (
      <Card className="mt-4">
        <p className="text-sm text-muted">Install {BRAND.name} for quicker access and notifications.</p>
        <Button className="mt-3" onClick={() => void prompt.prompt()}>Install app</Button>
      </Card>
    );
  if (isIOS())
    return (
      <Card className="mt-4">
        <p className="font-medium">On iPhone or iPad</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-muted">
          <li>Open this page in <strong className="text-ink">Safari</strong>.</li>
          <li>Tap the <strong className="text-ink">Share</strong> button <span aria-hidden>(the square with an arrow pointing up)</span>.</li>
          <li>Choose <strong className="text-ink">Add to Home Screen</strong>, then <strong className="text-ink">Add</strong>.</li>
          <li>Open {BRAND.name} from your home screen.</li>
        </ol>
        <p className="mt-3 text-xs text-muted">Notifications on iPhone and iPad only work after you add the app to your home screen.</p>
      </Card>
    );
  return compact ? null : (
    <Card className="mt-4 text-sm text-muted">In your browser's menu, choose “Install app” or “Add to Home screen”.</Card>
  );
}

export function UpdateBanner() {
  const updateReady = useInstall((s) => s.updateReady);
  if (!updateReady) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[70] flex items-center justify-center gap-3 bg-ink px-4 py-2 text-sm text-paper">
      A new version is available.
      <button className="font-semibold underline" onClick={updateReady}>Reload</button>
    </div>
  );
}
