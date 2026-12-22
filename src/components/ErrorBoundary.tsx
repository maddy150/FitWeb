import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090A0C] text-[#F2F4F7] flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-xl border border-[#242933] bg-[#101216] p-6">
            <p className="text-xs font-medium text-[#EF4444]">Application Error</p>
            <h1 className="mt-2 font-display text-2xl font-bold text-[#F2F4F7]">
              Something went wrong while loading FitWeb
            </h1>
            <p className="mt-2 text-xs font-mono text-[#94A3B8] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 rounded-lg bg-[#B8F135] px-4 py-2 text-xs font-semibold text-[#090A0C] hover:bg-[#C9F75E] cursor-pointer"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
