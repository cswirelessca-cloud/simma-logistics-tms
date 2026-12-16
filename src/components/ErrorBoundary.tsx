import { Component, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<
  { children: ReactNode },
  State
> {

  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-gray-100 p-6">
          <div className="w-full max-w-lg rounded-xl border border-red-200 bg-white p-6">
            <h1 className="text-lg font-semibold text-red-700">
              The app hit an error and could not start
            </h1>
            <p className="mt-2 text-sm text-gray-600">
              Refresh the page to try again. If this keeps happening, the
              message below helps pinpoint the cause:
            </p>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-gray-900 p-3 text-xs text-gray-100">
              {this.state.error.message}
            </pre>
            <button
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
            >
              Refresh
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
