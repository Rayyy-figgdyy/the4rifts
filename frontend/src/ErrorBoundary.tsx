import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** Shown instead of the children after an error; `reset` re-renders them. */
  fallback: (reset: () => void) => ReactNode;
  /** Where the error happened, for the console message. */
  name: string;
  children: ReactNode;
}

/**
 * Catches errors thrown while rendering (or in effects of) its children, logs them with console.error and
 * shows `fallback` instead, so one broken part of the page can't unmount the whole app and leave it blank.
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`UrbanLens: error in ${this.props.name}`, error, info.componentStack);
  }

  render() {
    return this.state.failed ? this.props.fallback(() => this.setState({ failed: false })) : this.props.children;
  }
}
