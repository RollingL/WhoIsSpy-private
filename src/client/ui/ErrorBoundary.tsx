import { Component, type ReactNode } from "react";

/** 兜底：界面渲染出错时给出可恢复的提示，而不是白屏 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-lg font-semibold">界面出了点问题</p>
        <p className="text-mute text-sm">重新加载后会自动回到房间，对局不受影响。</p>
        <button type="button" className="bg-accent min-h-11 rounded-xl px-6 font-semibold text-white" onClick={() => location.reload()}>
          重新加载
        </button>
      </div>
    );
  }
}
