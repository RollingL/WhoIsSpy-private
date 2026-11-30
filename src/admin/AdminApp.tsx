/**
 * 词库管理后台：/admin
 * 登录 → 按分类浏览、搜索、添加、编辑、批量删除 / 移动 / 标记不常见，
 * 调整各分类出现概率，查看历史版本并一键恢复。每次保存立即在游戏里生效。
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { splitLine, type AdminBank, type AdminCategory, type AdminOp, type AdminPair, type Skipped } from "../shared/admin";
import { getToken, loadBank, login, runOp, setToken } from "./api";

type Filter = number | "all" | "rare";
const PAGE = 200;

export function AdminApp() {
  const [authed, setAuthed] = useState(Boolean(getToken()));
  return authed ? <Manager onLogout={() => { setToken(null); setAuthed(false); }} /> : <Login onDone={() => setAuthed(true)} />;
}

// ================= 登录 =================

function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    const res = await login(password);
    setBusy(false);
    if (res.ok) onDone();
    else setError(res.message);
  };
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <form
        className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-sm ring-1 ring-black/5"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
      >
        <h1 className="text-xl font-bold">词库管理</h1>
        <p className="mt-1 text-sm text-gray-500">谁是卧底 · 管理员登录</p>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          className="mt-5 w-full rounded-xl border border-gray-200 px-4 py-3 text-base outline-none focus:border-brand"
          placeholder="管理员密码"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
        />
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={busy || !password} className="mt-4 w-full rounded-xl bg-brand py-3 font-semibold text-white disabled:opacity-50">
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
    </div>
  );
}

// ================= 主界面 =================

type Dialog =
  | { kind: "edit"; pair: AdminPair | null }
  | { kind: "weights" }
  | { kind: "history" }
  | { kind: "move" }
  | { kind: "confirm"; title: string; body: ReactNode; action: string; danger?: boolean; op: AdminOp; after?: () => void }
  | null;

function Manager({ onLogout }: { onLogout: () => void }) {
  const [bank, setBank] = useState<AdminBank | null>(null);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [toast, setToast] = useState<{ text: string; skipped?: Skipped[]; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    const res = await loadBank();
    if (res.ok) setBank(res.bank);
    else if (res.error === "unauthorized") onLogout();
    else setLoadError(res.message);
  };
  useEffect(() => { void refresh(); }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.skipped?.length ? 8000 : 3000);
    return () => clearTimeout(t);
  }, [toast]);

  /** 提交一次修改；成功返回 true */
  const save = async (op: AdminOp): Promise<boolean> => {
    if (!bank || busy) return false;
    setBusy(true);
    const res = await runOp(bank, op);
    setBusy(false);
    if (res.ok) {
      setBank(res.bank);
      const alive = new Set(res.bank.pairs.map((p) => p[0]));
      setSelected((s) => new Set([...s].filter((id) => alive.has(id))));
      setToast({ text: res.message, skipped: res.skipped });
      return true;
    }
    if (res.error === "unauthorized") onLogout();
    if (res.bank) setBank(res.bank);
    setToast({ text: res.message, error: true });
    return false;
  };

  const cats = bank?.categories ?? [];
  const catName = useMemo(() => new Map(cats.map((c) => [c.id, c.name])), [cats]);
  const counts = useMemo(() => {
    const m = new Map<number, { all: number; playable: number }>();
    for (const c of cats) m.set(c.id, { all: 0, playable: 0 });
    for (const [, , , cat, rare] of bank?.pairs ?? []) {
      const x = m.get(cat);
      if (!x) continue;
      x.all++;
      if (!rare) x.playable++;
    }
    return m;
  }, [bank]);
  const rareCount = useMemo(() => (bank?.pairs ?? []).filter((p) => p[4]).length, [bank]);

  const visible = useMemo(() => {
    const q = query.trim();
    const list = (bank?.pairs ?? []).filter(([, a, b, cat, rare]) => {
      if (filter === "rare" ? !rare : filter !== "all" && cat !== filter) return false;
      return !q || a.includes(q) || b.includes(q);
    });
    // 按分类顺序排，同一分类里先加的在前
    const order = new Map(cats.map((c, i) => [c.id, i]));
    return list.sort((x, y) => (order.get(x[3]) ?? 0) - (order.get(y[3]) ?? 0) || x[0] - y[0]);
  }, [bank, filter, query]);

  useEffect(() => setLimit(PAGE), [filter, query]);

  if (!bank) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-4 text-gray-500">
        {loadError ? (
          <>
            <p className="text-red-600">{loadError}</p>
            <button className="rounded-lg bg-white px-4 py-2 ring-1 ring-gray-200" onClick={() => { setLoadError(""); void refresh(); }}>重试</button>
          </>
        ) : (
          "加载中…"
        )}
      </div>
    );
  }

  const playableTotal = cats.reduce((n, c) => n + (c.weight > 0 ? counts.get(c.id)!.playable : 0), 0);
  const allVisibleSelected = visible.length > 0 && visible.every((p) => selected.has(p[0]));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () =>
    setSelected((s) => {
      const n = new Set(s);
      for (const p of visible) {
        if (allVisibleSelected) n.delete(p[0]);
        else n.add(p[0]);
      }
      return n;
    });
  const ids = [...selected];

  return (
    <div className="mx-auto min-h-dvh max-w-4xl pb-32">
      {/* 顶栏 */}
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-[#f6f5fb]/95 px-4 pt-[max(env(safe-area-inset-top),12px)] pb-3 backdrop-blur">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold">词库管理</h1>
            <p className="text-xs text-gray-500">
              共 {bank.pairs.length} 组 · 游戏里可抽到 {playableTotal} 组 · 版本 #{bank.version}
            </p>
          </div>
          <HeaderButton onClick={() => setDialog({ kind: "weights" })}>分类与概率</HeaderButton>
          <HeaderButton onClick={() => setDialog({ kind: "history" })}>历史</HeaderButton>
          <HeaderButton onClick={onLogout}>退出</HeaderButton>
        </div>

        {/* 分类标签 */}
        <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          <Chip active={filter === "all"} onClick={() => setFilter("all")}>全部 {bank.pairs.length}</Chip>
          {cats.map((c) => (
            <Chip key={c.id} active={filter === c.id} onClick={() => setFilter(c.id)} dim={c.weight === 0}>
              {c.name} {counts.get(c.id)!.all}
            </Chip>
          ))}
          <Chip active={filter === "rare"} onClick={() => setFilter("rare")} tone="amber">不常见 {rareCount}</Chip>
        </div>

        {/* 搜索和添加 */}
        <div className="mt-2 flex gap-2">
          <input
            type="search"
            className="min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 py-2 text-base outline-none focus:border-brand"
            placeholder="搜索词语"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="shrink-0 rounded-xl bg-brand px-4 py-2 font-semibold text-white" onClick={() => setDialog({ kind: "edit", pair: null })}>
            + 添加
          </button>
        </div>
      </header>

      {/* 列表 */}
      <div className="px-4 pt-3">
        <div className="flex items-center gap-3 px-1 pb-2 text-sm text-gray-500">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-5" checked={allVisibleSelected} onChange={toggleAll} disabled={!visible.length} />
            全选{filter === "all" && !query ? "" : "筛选结果"}
          </label>
          <span className="ml-auto">{query || filter !== "all" ? `找到 ${visible.length} 组` : ""}</span>
        </div>
        {filter !== "all" && filter !== "rare" && cats.find((c) => c.id === filter)?.weight === 0 && (
          <p className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">这个分类的概率是 0，游戏里不会抽到。可在「分类与概率」里调整。</p>
        )}
        {filter === "rare" && (
          <p className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">标为「不常见」的词组保留在词库里，但游戏里不会抽到。</p>
        )}
        <ul className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">
          {visible.slice(0, limit).map((p) => (
            <PairRow
              key={p[0]}
              pair={p}
              category={filter === "all" || filter === "rare" ? catName.get(p[3]) : undefined}
              checked={selected.has(p[0])}
              onToggle={() => toggle(p[0])}
              onEdit={() => setDialog({ kind: "edit", pair: p })}
            />
          ))}
          {!visible.length && <li className="px-4 py-10 text-center text-gray-400">{query ? "没有找到相关词组" : "这里还没有词组"}</li>}
        </ul>
        {visible.length > limit && (
          <button className="mt-3 w-full rounded-xl bg-white py-3 text-sm text-gray-600 ring-1 ring-black/5" onClick={() => setLimit((n) => n + PAGE)}>
            显示更多（还有 {visible.length - limit} 组）
          </button>
        )}
      </div>

      {/* 批量操作栏 */}
      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white/95 px-4 pt-3 pb-[max(env(safe-area-inset-bottom),12px)] backdrop-blur">
          <div className="mx-auto max-w-4xl">
            <div className="mb-2 flex items-center">
              <span className="text-sm font-semibold">已选 {selected.size} 组</span>
              <button className="ml-auto text-sm text-gray-500" onClick={() => setSelected(new Set())}>取消选择</button>
            </div>
            <div className="grid grid-cols-3 gap-2">
            <BarButton onClick={() => setDialog({ kind: "move" })}>移到分类</BarButton>
            <BarButton onClick={() => void save({ op: "rare", ids, rare: !ids.every((id) => bank.pairs.find((p) => p[0] === id)?.[4]) })}>
              {ids.every((id) => bank.pairs.find((p) => p[0] === id)?.[4]) ? "取消不常见" : "标为不常见"}
            </BarButton>
            <BarButton
              danger
              onClick={() =>
                setDialog({
                  kind: "confirm",
                  title: `删除 ${selected.size} 组词？`,
                  body: <SamplePairs bank={bank} ids={ids} />,
                  action: "删除",
                  danger: true,
                  op: { op: "delete", ids },
                  after: () => setSelected(new Set()),
                })
              }
            >
              删除
            </BarButton>
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 */}
      {dialog?.kind === "edit" && (
        <EditDialog
          pair={dialog.pair}
          cats={cats}
          defaultCat={typeof filter === "number" ? filter : (cats[0]?.id ?? 0)}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={async (op) => {
            if (!(await save(op))) return;
            setDialog(null);
            // 新加的词组：直接搜出来给你看
            if (op.op === "add") {
              setFilter(op.cat);
              setQuery(splitLine(op.lines[0] ?? "")?.[0] ?? "");
            }
          }}
          onDelete={(p) =>
            setDialog({
              kind: "confirm",
              title: "删除这组词？",
              body: <p className="text-gray-600">「{p[1]}｜{p[2]}」</p>,
              action: "删除",
              danger: true,
              op: { op: "delete", ids: [p[0]] },
            })
          }
        />
      )}
      {dialog?.kind === "weights" && (
        <WeightsDialog bank={bank} counts={counts} busy={busy} save={save} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "history" && (
        <HistoryDialog
          bank={bank}
          onClose={() => setDialog(null)}
          onRestore={(v) =>
            setDialog({
              kind: "confirm",
              title: `恢复到版本 #${v.id}？`,
              body: (
                <p className="text-gray-600">
                  词库会变回 {fmtTime(v.at)} 那次保存后的样子（{v.total} 组），分类和概率也一起恢复。恢复本身也会记一个新版本，后悔了还能再恢复回来。
                </p>
              ),
              action: "恢复",
              op: { op: "restore", version: v.id },
            })
          }
        />
      )}
      {dialog?.kind === "move" && (
        <Modal title={`把 ${selected.size} 组移到…`} onClose={() => setDialog(null)}>
          <div className="grid grid-cols-2 gap-2">
            {cats.map((c) => (
              <button
                key={c.id}
                disabled={busy}
                className="rounded-xl bg-gray-50 px-3 py-3 text-left ring-1 ring-gray-200 hover:ring-brand"
                onClick={async () => { if (await save({ op: "move", ids, cat: c.id })) { setDialog(null); setSelected(new Set()); } }}
              >
                {c.name}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {dialog?.kind === "confirm" && (
        <Modal title={dialog.title} onClose={() => setDialog(null)}>
          {dialog.body}
          <div className="mt-5 flex justify-end gap-2">
            <button className="rounded-xl px-4 py-2 text-gray-600" onClick={() => setDialog(null)}>取消</button>
            <button
              disabled={busy}
              className={`rounded-xl px-5 py-2 font-semibold text-white disabled:opacity-50 ${dialog.danger ? "bg-red-600" : "bg-brand"}`}
              onClick={async () => {
                const after = dialog.after;
                if (await save(dialog.op)) {
                  after?.();
                  setDialog(null);
                }
              }}
            >
              {dialog.action}
            </button>
          </div>
        </Modal>
      )}

      {toast && (
        <div className={`fixed inset-x-0 z-50 flex justify-center px-4 ${selected.size ? "bottom-32" : "bottom-6"}`}>
          <div
            role="status"
            className={`max-h-60 max-w-md overflow-y-auto rounded-2xl px-4 py-3 text-sm text-white shadow-lg ${toast.error ? "bg-red-600" : "bg-gray-900"}`}
            onClick={() => setToast(null)}
          >
            <p>{toast.text}{!toast.error && toast.text.startsWith("已") ? "，游戏里马上生效" : ""}</p>
            {toast.skipped?.map((s, i) => (
              <p key={i} className="mt-1 text-xs text-white/70">「{s.line}」{s.reason}</p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ================= 列表行 =================

function PairRow(props: { pair: AdminPair; category?: string; checked: boolean; onToggle: () => void; onEdit: () => void }) {
  const [, a, b, , rare] = props.pair;
  return (
    <li className={`flex items-center gap-3 border-b border-gray-100 px-3 py-2.5 last:border-0 ${props.checked ? "bg-brand-soft" : ""}`}>
      <input type="checkbox" className="size-5 shrink-0" checked={props.checked} onChange={props.onToggle} aria-label={`选择 ${a} ${b}`} />
      <button className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-left" onClick={props.onEdit}>
        <span className={`font-medium ${rare ? "text-gray-400" : ""}`}>
          {a}
          <span className="mx-1.5 text-gray-300">｜</span>
          {b}
        </span>
        {props.category && <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-xs text-gray-500">{props.category}</span>}
        {rare ? <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700">不常见</span> : null}
      </button>
      <button className="shrink-0 rounded-lg px-2 py-1 text-sm text-brand" onClick={props.onEdit}>编辑</button>
    </li>
  );
}

function SamplePairs({ bank, ids }: { bank: AdminBank; ids: number[] }) {
  const set = new Set(ids);
  const list = bank.pairs.filter((p) => set.has(p[0]));
  return (
    <div className="text-gray-600">
      <p>{list.slice(0, 8).map((p) => `${p[1]}｜${p[2]}`).join("、")}{list.length > 8 ? ` 等 ${list.length} 组` : ""}</p>
      <p className="mt-2 text-sm text-gray-400">删错了可以在「历史」里一键恢复。</p>
    </div>
  );
}

// ================= 添加 / 编辑 =================

function EditDialog(props: {
  pair: AdminPair | null;
  cats: AdminCategory[];
  defaultCat: number;
  busy: boolean;
  onClose: () => void;
  onSave: (op: AdminOp) => void;
  onDelete: (p: AdminPair) => void;
}) {
  const { pair } = props;
  const [a, setA] = useState(pair?.[1] ?? "");
  const [b, setB] = useState(pair?.[2] ?? "");
  const [cat, setCat] = useState(pair?.[3] ?? props.defaultCat);
  const [rare, setRare] = useState(Boolean(pair?.[4]));
  const submit = () => {
    if (!a.trim() || !b.trim()) return;
    if (pair) props.onSave({ op: "edit", id: pair[0], a, b, cat, rare });
    else props.onSave({ op: "add", cat, lines: [`${a.trim()}|${b.trim()}`] });
  };
  return (
    <Modal title={pair ? "编辑词组" : "添加词组"} onClose={props.onClose}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="grid grid-cols-2 gap-2">
          <Field label="词语 A" value={a} onChange={setA} autoFocus />
          <Field label="词语 B" value={b} onChange={setB} />
        </div>
        <p className="mt-1 text-xs text-gray-400">每个词最多 7 个字，只能用汉字、字母、数字。哪个是平民词每局随机。</p>
        <label className="mt-4 block text-sm text-gray-600">分类</label>
        <select
          className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-base"
          value={cat}
          onChange={(e) => setCat(Number(e.target.value))}
        >
          {props.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {pair && (
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={rare} onChange={(e) => setRare(e.target.checked)} />
            不常见（保留在词库，但游戏里不抽）
          </label>
        )}
        <div className="mt-6 flex items-center gap-2">
          {pair && (
            <button type="button" className="rounded-xl px-3 py-2 text-red-600" onClick={() => props.onDelete(pair)}>删除</button>
          )}
          <button type="button" className="ml-auto rounded-xl px-4 py-2 text-gray-600" onClick={props.onClose}>取消</button>
          <button type="submit" disabled={props.busy || !a.trim() || !b.trim()} className="rounded-xl bg-brand px-5 py-2 font-semibold text-white disabled:opacity-50">
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ================= 分类与概率 =================

function WeightsDialog(props: {
  bank: AdminBank;
  counts: Map<number, { all: number; playable: number }>;
  busy: boolean;
  save: (op: AdminOp) => Promise<boolean>;
  onClose: () => void;
}) {
  const { bank, counts, busy, save } = props;
  const [weights, setWeights] = useState<Record<number, number>>(() => Object.fromEntries(bank.categories.map((c) => [c.id, c.weight])));
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AdminCategory | null>(null);

  // 分类增删后，保留正在编辑的数字，新分类用它自己的
  useEffect(() => {
    setWeights((w) => Object.fromEntries(bank.categories.map((c) => [c.id, w[c.id] ?? c.weight])));
  }, [bank.categories]);

  const usable = bank.categories.filter((c) => (weights[c.id] ?? 0) > 0 && (counts.get(c.id)?.playable ?? 0) > 0);
  const sum = usable.reduce((n, c) => n + weights[c.id]!, 0);
  const pct = (c: AdminCategory) => (usable.includes(c) && sum > 0 ? Math.round((weights[c.id]! / sum) * 1000) / 10 : 0);
  const dirty = bank.categories.some((c) => weights[c.id] !== c.weight);
  const setW = (id: number, v: number) => setWeights((w) => ({ ...w, [id]: Math.max(0, Math.min(100, Math.round(v) || 0)) }));

  if (deleting) {
    const n = counts.get(deleting.id)?.all ?? 0;
    const others = bank.categories.filter((c) => c.id !== deleting.id);
    return (
      <Modal title={`删除分类「${deleting.name}」`} onClose={() => setDeleting(null)}>
        <p className="text-gray-600">{n ? `这个分类里有 ${n} 组词。要怎么处理？` : "这个分类是空的。"}</p>
        <div className="mt-4 grid gap-2">
          {n > 0 &&
            others.map((c) => (
              <button
                key={c.id}
                disabled={busy}
                className="rounded-xl bg-gray-50 px-3 py-2.5 text-left ring-1 ring-gray-200 hover:ring-brand"
                onClick={async () => { if (await save({ op: "cat_delete", id: deleting.id, moveTo: c.id })) setDeleting(null); }}
              >
                把词组移到「{c.name}」，再删除分类
              </button>
            ))}
          <button
            disabled={busy}
            className="rounded-xl bg-red-50 px-3 py-2.5 text-left text-red-700 ring-1 ring-red-200"
            onClick={async () => { if (await save({ op: "cat_delete", id: deleting.id, moveTo: null })) setDeleting(null); }}
          >
            {n ? `连同 ${n} 组词一起删除` : "删除"}
          </button>
          <button className="py-2 text-gray-500" onClick={() => setDeleting(null)}>取消</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="分类与出现概率"
      onClose={props.onClose}
      wide
      footer={
        <>
          <button className="text-sm text-gray-500" onClick={() => setWeights(Object.fromEntries(bank.categories.map((c) => [c.id, 10])))}>
            全部设为一样
          </button>
          <button className="ml-auto rounded-xl px-4 py-2 text-gray-600" onClick={props.onClose}>关闭</button>
          <button
            disabled={!dirty || busy}
            className="rounded-xl bg-brand px-5 py-2 font-semibold text-white disabled:opacity-40"
            onClick={() => void save({ op: "weights", weights: bank.categories.map((c) => ({ id: c.id, weight: weights[c.id] ?? c.weight })) })}
          >
            保存概率
          </button>
        </>
      }
    >
      <p className="text-sm text-gray-500">
        每局开始时，先按下面的「权重」抽一个分类，再从这个分类里随机抽一组词。权重越大越容易抽到，填 0 就不会出现。右边是换算出来的实际概率。
      </p>
      <ul className="mt-4 divide-y divide-gray-100">
        {bank.categories.map((c) => {
          const n = counts.get(c.id)!;
          return (
            <li key={c.id} className="py-3">
              <div className="flex items-center gap-2">
                {renaming?.id === c.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={async (e) => { e.preventDefault(); if (await save({ op: "cat_rename", id: c.id, name: renaming.name })) setRenaming(null); }}
                  >
                    <input autoFocus className="w-28 rounded-lg border border-gray-200 px-2 py-1" value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} maxLength={8} />
                    <button className="text-sm text-brand" disabled={busy}>确定</button>
                    <button type="button" className="text-sm text-gray-500" onClick={() => setRenaming(null)}>取消</button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <span className="font-medium">{c.name}</span>
                    <span className="ml-2 text-xs text-gray-400">{n.playable} 组可用{n.all > n.playable ? `（另有 ${n.all - n.playable} 组不常见）` : ""}</span>
                  </div>
                )}
                <span className={`w-14 text-right font-semibold tabular-nums ${pct(c) ? "text-brand" : "text-gray-300"}`}>{pct(c)}%</span>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={weights[c.id] ?? 0}
                  onChange={(e) => setW(c.id, Number(e.target.value))}
                  className="flex-1 accent-[#6d4aff]"
                  aria-label={`${c.name} 权重`}
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  inputMode="numeric"
                  value={weights[c.id] ?? 0}
                  onChange={(e) => setW(c.id, Number(e.target.value))}
                  className="w-16 rounded-lg border border-gray-200 px-2 py-1 text-center"
                />
              </div>
              {renaming?.id !== c.id && (
                <div className="mt-1 flex gap-3 text-xs">
                  <button className="text-gray-500" onClick={() => setRenaming({ id: c.id, name: c.name })}>改名</button>
                  <button className="text-red-500" onClick={() => setDeleting(c)}>删除分类</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {adding === null ? (
        <button className="mt-2 text-sm text-brand" onClick={() => setAdding("")}>+ 新建分类</button>
      ) : (
        <form
          className="mt-2 flex gap-2"
          onSubmit={async (e) => { e.preventDefault(); if (await save({ op: "cat_add", name: adding, weight: 10 })) setAdding(null); }}
        >
          <input autoFocus className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2" placeholder="分类名（最多 8 个字）" value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={8} />
          <button className="rounded-lg bg-brand px-3 text-sm text-white" disabled={busy || !adding.trim()}>添加</button>
          <button type="button" className="px-2 text-sm text-gray-500" onClick={() => setAdding(null)}>取消</button>
        </form>
      )}
    </Modal>
  );
}

// ================= 历史 =================

function HistoryDialog(props: { bank: AdminBank; onClose: () => void; onRestore: (v: AdminBank["history"][number]) => void }) {
  return (
    <Modal title="历史版本" onClose={props.onClose} wide>
      <p className="text-sm text-gray-500">每次保存都会记一个版本（保留最近 100 个）。点「恢复」可以把词库变回当时的样子。</p>
      <ul className="mt-3 divide-y divide-gray-100">
        {props.bank.history.map((h) => (
          <li key={h.id} className="flex items-start gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm">{h.summary}</p>
              <p className="mt-0.5 text-xs text-gray-400">#{h.id} · {fmtTime(h.at)} · 共 {h.total} 组</p>
            </div>
            {h.id === props.bank.version ? (
              <span className="shrink-0 rounded-lg bg-brand-soft px-2 py-1 text-xs text-brand">当前</span>
            ) : (
              <button className="shrink-0 rounded-lg px-2 py-1 text-sm text-brand ring-1 ring-brand/30" onClick={() => props.onRestore(h)}>恢复</button>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}

// ================= 小组件 =================

function Modal(props: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30 sm:items-center sm:p-4" onClick={props.onClose}>
      <div
        role="dialog"
        aria-label={props.title}
        className={`flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-xl sm:rounded-3xl ${props.wide ? "sm:max-w-lg" : "sm:max-w-md"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="shrink-0 px-5 pt-5 pb-3 text-lg font-bold">{props.title}</h2>
        <div className={`min-h-0 flex-1 overflow-y-auto px-5 ${props.footer ? "pb-3" : "pb-[max(env(safe-area-inset-bottom),20px)]"}`}>{props.children}</div>
        {props.footer && (
          <div className="flex shrink-0 items-center gap-2 border-t border-gray-100 px-5 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]">{props.footer}</div>
        )}
      </div>
    </div>
  );
}

function Field(props: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <label className="block">
      <span className="text-sm text-gray-600">{props.label}</span>
      <input
        autoFocus={props.autoFocus}
        className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2.5 text-base outline-none focus:border-brand"
        value={props.value}
        maxLength={7}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}

function HeaderButton(props: { onClick: () => void; children: ReactNode }) {
  return (
    <button className="shrink-0 rounded-lg bg-white px-2.5 py-1.5 text-sm ring-1 ring-gray-200" onClick={props.onClick}>
      {props.children}
    </button>
  );
}

function Chip(props: { active: boolean; onClick: () => void; children: ReactNode; dim?: boolean; tone?: "amber" }) {
  const base = props.active
    ? props.tone === "amber" ? "bg-amber-500 text-white" : "bg-brand text-white"
    : props.tone === "amber" ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200" : "bg-white text-gray-700 ring-1 ring-gray-200";
  return (
    <button className={`shrink-0 rounded-full px-3 py-1.5 text-sm whitespace-nowrap ${base} ${props.dim && !props.active ? "opacity-50" : ""}`} onClick={props.onClick}>
      {props.children}
    </button>
  );
}

function BarButton(props: { onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      className={`rounded-xl px-2 py-2.5 text-sm font-medium ${props.danger ? "bg-red-600 text-white" : "bg-gray-100 text-gray-800"}`}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}
