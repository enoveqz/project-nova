import { Component, type ReactNode } from 'react';

/** Keeps a failing area (e.g. WebGL unavailable) from taking down the whole app. */
export class ErrorBoundary extends Component<{ title: string; onBack?: () => void; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="viewport-error">
        <h3>{this.props.title}</h3>
        <p className="muted">{this.state.error.message}</p>
        <p className="muted small">Häufige Ursache: Grafiktreiber veraltet oder Hardwarebeschleunigung deaktiviert.</p>
        <div className="btn-row">
          <button onClick={() => this.setState({ error: null })}>Erneut versuchen</button>
          {this.props.onBack && (
            <button className="primary" onClick={this.props.onBack}>
              Zurück zu 2D
            </button>
          )}
        </div>
      </div>
    );
  }
}
