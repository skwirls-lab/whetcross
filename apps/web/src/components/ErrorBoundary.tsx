import { Component, type ReactNode } from 'react';
import { tellBrokenScreen } from '@/lib/brokenScreen';
import { isMissingPart, reloadAfresh, reloadOnce } from '@/lib/recover';
import { Button, PageSpinner } from './ui';

interface Props {
  children: ReactNode;
  /** When this changes (the person went somewhere else), the broken screen is left behind. */
  resetKey?: string;
}

/** Long enough for data that was wrong for a moment (half of a change had arrived) to be right again. */
const RETRY_MS = 1500;

/**
 * What is shown instead of a blank page when a screen fails. It uses no router, no store, and no data, since any of
 * those may be what failed. A fault may be a passing one, so the screen is tried once more before anything is said.
 */
export class ErrorBoundary extends Component<Props, { error: unknown; waiting: boolean; busy: boolean }> {
  override state = { error: null as unknown, waiting: false, busy: false };
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retried = false;
  private reloading = false;

  private readonly again = () => {
    this.setState({ busy: true });
    void reloadAfresh();
  };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown error') };
  }

  override componentDidCatch(error: unknown) {
    console.error('A screen could not be shown', error);
    if (isMissingPart(error)) {
      // A new version was published while this one was open: load it, without a word if that is all it takes.
      this.reloading = reloadOnce();
      if (this.reloading) this.setState({ waiting: true });
      else tellBrokenScreen(error);
    } else if (!this.retried) {
      this.retried = true;
      this.setState({ waiting: true });
      this.retry = setTimeout(() => this.setState({ error: null, waiting: false }), RETRY_MS);
    } else tellBrokenScreen(error);
  }

  override componentDidUpdate(prev: Props) {
    if (prev.resetKey === this.props.resetKey || this.reloading) return;
    clearTimeout(this.retry);
    this.retried = false;
    if (this.state.error) this.setState({ error: null, waiting: false });
  }

  override componentWillUnmount() {
    clearTimeout(this.retry);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    if (this.state.waiting) return <PageSpinner />;
    const offline = isMissingPart(this.state.error) && !navigator.onLine;
    return (
      <div role="alert" className="mx-auto flex min-h-[60dvh] max-w-sm flex-col items-center justify-center gap-3 px-6 text-center">
        <span aria-hidden className="text-4xl">🌾</span>
        <h1 className="text-lg font-semibold text-ink">{offline ? 'This screen needs a connection' : 'This screen could not be shown'}</h1>
        <p className="text-[15px] text-muted">{offline ? 'It has not been saved on this device yet. The Bible and logging still work offline.' : 'Everything you have logged is safe. Loading the app again usually puts it right. We are told that this happened, but not to whom.'}</p>
        <Button busy={this.state.busy} onClick={this.again}>Load again</Button>
        <a href="/" className="min-h-9 py-1.5 text-sm font-medium text-accent hover:underline">Go to Home</a>
      </div>
    );
  }
}
