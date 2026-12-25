import { Component, type ReactNode } from "react";

/** Shows another car when a mod's model is missing or cannot be used. */
export class ModBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  /** Keep the fallback active until a different model key remounts this boundary. */
  static getDerivedStateFromError() {
    return { failed: true };
  }

  /** Replace a failed mod without unmounting the rest of the scene. */
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
