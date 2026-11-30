/**
 * 皮肤：整套界面的外观（配色、背景图、头像图、身份图）。
 * 全房间共用一套，由服务端下发（视图里的 skin 字段）；这里把它记在本机，
 * 这样下次打开时在连上房间之前（昵称页、加载中）就能先用上次的皮肤。
 * 「经典」皮肤另外还能选浅色 / 深色，这个是每人各选各的。
 */
import { useSyncExternalStore } from "react";
import { DEFAULT_SKIN, SKINS, type Skin } from "../../shared/protocol";

export type ThemePref = "system" | "light" | "dark";

/** 带图片素材的皮肤：每套 12 张头像图（public/art/<皮肤>/avatar-01.webp 起） */
export const ART_AVATAR_COUNT = 12;
export const hasArt = (skin: Skin): skin is "style1" | "style2" => skin !== "classic";

const THEME_COLOR: Record<Skin, { light: string; dark: string }> = {
  classic: { light: "#f3eeff", dark: "#171427" },
  style1: { light: "#060a16", dark: "#060a16" },
  style2: { light: "#fff5e7", dark: "#fff5e7" },
};

const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

/** 本次打开期间的当前值。本机存储只负责「下次打开还记得」，存储不可用时界面照样能切换 */
const current = new Map<string, string>();

function read(key: string): string | null {
  const now = current.get(key);
  if (now !== undefined) return now;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  current.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式下忽略 */
  }
}

function readSkin(): Skin {
  const v = read("skin");
  return v !== null && Object.hasOwn(SKINS, v) ? (v as Skin) : DEFAULT_SKIN;
}
function readTheme(): ThemePref {
  const v = read("theme");
  return v === "light" || v === "dark" ? v : "system";
}

function apply(): void {
  const skin = readSkin();
  const pref = readTheme();
  const dark = skin === "style1" || (skin === "classic" && (pref === "dark" || (pref === "system" && media.matches)));
  const root = document.documentElement;
  root.dataset.skin = skin;
  root.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[skin][dark ? "dark" : "light"]);
}
media.addEventListener("change", apply);

function changed(): void {
  apply();
  for (const fn of listeners) fn();
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** 记下房间当前的皮肤并立刻应用（由 Room 在收到视图时调用） */
export function rememberSkin(skin: Skin): void {
  if (readSkin() === skin && document.documentElement.dataset.skin === skin) return;
  write("skin", skin);
  changed();
}
export function setThemePref(pref: ThemePref): void {
  write("theme", pref);
  changed();
}
export function useSkin(): Skin {
  return useSyncExternalStore(subscribe, readSkin);
}
export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, readTheme);
}

/** 素材图片的地址 */
export function artSrc(skin: "style1" | "style2", name: string): string {
  return `/art/${skin}/${name}.webp`;
}
