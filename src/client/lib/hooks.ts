import { useEffect, useState, useSyncExternalStore } from "react";

/** 距离 endsAt 还剩多少秒（按服务端时钟）。只在有倒计时的时候才启动定时器。 */
export function useCountdown(endsAt: number | null, clockOffset: number): number | null {
  const [, force] = useState(0);
  useEffect(() => {
    if (endsAt === null) return;
    const timer = window.setInterval(() => force((n) => n + 1), 250);
    return () => window.clearInterval(timer);
  }, [endsAt]);
  if (endsAt === null) return null;
  return Math.max(0, Math.ceil((endsAt - (Date.now() + clockOffset)) / 1000));
}

// ---------- 主题 ----------

export type ThemePref = "system" | "light" | "dark";
const themeListeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

function readPref(): ThemePref {
  try {
    const v = localStorage.getItem("theme");
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function applyTheme(): void {
  const pref = readPref();
  const dark = pref === "dark" || (pref === "system" && media.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#000000" : "#f2f2f7");
}
media.addEventListener("change", applyTheme);

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem("theme", pref);
  } catch {
    /* 隐私模式下忽略 */
  }
  applyTheme();
  for (const fn of themeListeners) fn();
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore((fn) => {
    themeListeners.add(fn);
    return () => themeListeners.delete(fn);
  }, readPref);
}

// ---------- 视口（iOS 虚拟键盘适配） ----------

/**
 * iOS 弹出键盘时不会改变布局视口高度，而是把页面整体往上推。
 * 这里跟随 visualViewport，把应用高度设为「真正可见的高度」并抵消滚动偏移，
 * 这样输入框始终贴在键盘上方，聊天区域自动缩小，页面本身不会滚动。
 *
 * Android 等浏览器弹出键盘时是把页面本身压矮，那种情况由 CSS 的高度媒体查询处理（见 styles.css）。
 */
export function trackViewport(): void {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const update = () => {
    const height = vv?.height ?? window.innerHeight;
    root.style.setProperty("--app-h", `${height}px`);
    root.style.setProperty("--app-top", `${vv?.offsetTop ?? 0}px`);
    // 键盘弹出时可见高度明显小于窗口高度：此时底部不再需要 Home 指示条的安全边距
    root.classList.toggle("kbd", window.innerHeight - height > 120);
    if (window.scrollY !== 0 && !vv?.offsetTop) window.scrollTo(0, 0);
  };
  /** 正在输入的输入框如果落在可滚动区域的可见范围之外（如昵称页、设置面板），把它滚回来 */
  const reveal = () => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.scrollIntoView({ block: "nearest" });
  };
  // 有些浏览器在键盘动画结束后才更新可见高度，甚至不触发 resize 事件：聚焦变化后补量几次
  let timers: number[] = [];
  const settle = () => {
    for (const t of timers) window.clearTimeout(t);
    timers = [0, 120, 350, 700].map((ms) =>
      window.setTimeout(() => {
        update();
        reveal();
      }, ms),
    );
  };
  vv?.addEventListener("resize", update);
  vv?.addEventListener("scroll", update);
  window.addEventListener("resize", update);
  window.addEventListener("orientationchange", update);
  document.addEventListener("focusin", settle);
  document.addEventListener("focusout", settle);
  update();
}

// ---------- 应用更新 ----------

let waiting: ServiceWorker | null = null;
const updateListeners = new Set<() => void>();
const notifyUpdate = (sw: ServiceWorker | null) => {
  waiting = sw;
  for (const fn of updateListeners) fn();
};

/** 注册 Service Worker；发现新版本时只做提示，不自动刷新 */
export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) notifyUpdate(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const sw = reg.installing;
          sw?.addEventListener("statechange", () => {
            if (sw.state === "installed" && navigator.serviceWorker.controller) notifyUpdate(sw);
          });
        });
        // 回到前台时顺便检查更新
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") void reg.update().catch(() => {});
        });
      })
      .catch(() => {});
    // 只有用户主动点了「更新」才会切换到新版本并刷新
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) location.reload();
    });
  });
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (fn) => {
      updateListeners.add(fn);
      return () => updateListeners.delete(fn);
    },
    () => waiting !== null,
  );
}

export function applyUpdate(): void {
  waiting?.postMessage("SKIP_WAITING");
}

// ---------- 其他 ----------

export const isStandalone = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export const isIOS = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export function savedNickname(): string {
  try {
    return localStorage.getItem("nickname") ?? "";
  } catch {
    return "";
  }
}
export function saveNickname(name: string): void {
  try {
    localStorage.setItem("nickname", name);
  } catch {
    /* 忽略 */
  }
}
