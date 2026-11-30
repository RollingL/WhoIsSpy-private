/**
 * 游戏核心：服务端权威状态机。
 *
 * 纯 TypeScript，不依赖 React 或 Cloudflare API。所有时间、随机数都由外部注入，
 * 因此可以在单元测试里完整、确定地模拟一局游戏。
 *
 * 使用方式：每个外部事件（用户操作 / 连接变化 / 定时器）调用一次对应方法，
 * 方法同步地把状态推进到下一个稳定点；调用方随后持久化 state、下发视图、
 * 并按 nextDeadline() 设置下一次定时器。
 */
import {
  BLANK_MIN_PLAYERS,
  formatDuration,
  DEFAULT_SKIN,
  GAME_MODES,
  SKINS,
  GAME_OPTIONS,
  maxUndercover,
  UNDERCOVER_CHOICES,
  LIMITS,
  normalizeAvatar,
  normalizeName,
  normalizeText,
  type Action,
  type AvatarChoice,
  type Channel,
  type EndReason,
  type ErrorCode,
  type GameMode,
  type Skin,
  type GameSettings,
  type OptionKey,
  type OutReason,
  type Phase,
  type Role,
  type Variant,
  type VoteView,
  type Winner,
} from "../shared/protocol";
import { BLANK_TABLE, MAX_PLAYERS, maxVoteRounds, MIN_PLAYERS, ROLE_TABLE, RULES, type Timings } from "./config";
import type { Game, GamePlayer, RoomState, RoundRecord, User } from "./types";

export type WordPair = readonly [string, string];

export interface EngineDeps {
  timings: Timings;
  /** 返回 [0, 1) 的随机数 */
  random: () => number;
  newId: () => string;
  pairs: readonly WordPair[];
  maxOnline: number;
}

/** 引擎产生的聊天输出，由调用方负责持久化与分发 */
export interface ChatOut {
  ch: Channel;
  kind: "user" | "system" | "desc";
  uid: string | null;
  name: string | null;
  text: string;
}

export type Result = { ok: true } | { ok: false; err: ErrorCode };
const OK: Result = { ok: true };
const fail = (err: ErrorCode): Result => ({ ok: false, err });

const ROLE_NAME: Record<Role, string> = { civilian: "平民", undercover: "卧底", blank: "白板" };
const GAME_ACTIONS = new Set(["confirm_word", "describe", "end_discussion", "vote", "guess"]);

/** 猜词比较：忽略大小写与空白 */
const wordKey = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

export class Engine {
  /** 本次调用产生的聊天消息 */
  chat: ChatOut[] = [];
  /** 需要清空聊天记录（房间长期无人后的清理） */
  purgeChat = false;

  constructor(
    public s: RoomState,
    private deps: EngineDeps,
  ) {}

  // ================= 查询 =================

  get game(): Game | null {
    return this.s.game;
  }

  /** 是否有正在进行的对局 */
  get active(): boolean {
    return this.s.game !== null && this.s.game.result === null;
  }

  private player(uid: string): GamePlayer | undefined {
    return this.s.game?.players.find((p) => p.id === uid);
  }

  /** 是否为当前对局中仍存活的玩家 */
  isAlive(uid: string): boolean {
    return this.active && this.player(uid)?.alive === true;
  }

  private alive(): GamePlayer[] {
    return this.s.game!.players.filter((p) => p.alive);
  }

  private seated(): User[] {
    return Object.values(this.s.users).filter((u) => u.seat);
  }

  private get round(): RoundRecord {
    const g = this.s.game!;
    return g.rounds[g.rounds.length - 1]!;
  }

  /** 用户当前可以发言的频道 */
  chatChannel(uid: string): Channel | null {
    if (!this.active) return "public";
    if (!this.isAlive(uid)) return "spectator";
    return this.s.phase === "DISCUSSING" ? "public" : null;
  }

  /** 用户是否可以看到某频道（存活玩家看不到旁观频道） */
  canSee(uid: string, ch: Channel): boolean {
    return ch === "public" || !this.isAlive(uid);
  }

  /** 某个可调阶段的时长（毫秒）：玩家设置过就用设置值，否则用默认值 */
  private duration(key: OptionKey): number {
    const custom = this.s.settings?.[key];
    return custom ? custom * 1000 : this.deps.timings[key];
  }

  /** 当前生效的游戏设置（秒） */
  settings(): GameSettings {
    return {
      describe: Math.round(this.duration("describe") / 1000),
      discuss: Math.round(this.duration("discuss") / 1000),
      vote: Math.round(this.duration("vote") / 1000),
    };
  }

  /** 下一局的玩法模式 */
  mode(): GameMode {
    return this.s.mode ?? "classic";
  }

  /** 全房间共用的皮肤 */
  skin(): Skin {
    const skin = this.s.skin;
    return skin && Object.hasOwn(SKINS, skin) ? skin : DEFAULT_SKIN;
  }

  /** 下一个需要定时器唤醒的时间点 */
  nextDeadline(): number | null {
    const { s } = this;
    const grace = this.deps.timings.offlineGrace;
    const times = [s.endsAt, s.kickAt];
    for (const u of Object.values(s.users)) if (u.offlineAt !== null) times.push(u.offlineAt + grace);
    if (s.idleSince !== null) times.push(s.idleSince + this.deps.timings.idleCleanup);
    const valid = times.filter((t): t is number => t !== null);
    return valid.length ? Math.min(...valid) : null;
  }

  // ================= 连接生命周期 =================

  /** 用户上线（首次进入或重连）。name、avatar 为会话中记住的昵称与头像。 */
  connect(uid: string, name: string, now: number, avatar: AvatarChoice | null = null): Result {
    const { users } = this.s;
    const existing = users[uid];
    if (existing) {
      existing.online = true;
      existing.offlineAt = null;
    } else {
      const online = Object.values(users).filter((u) => u.online).length;
      if (online >= this.deps.maxOnline) return fail("full");
      users[uid] = { id: uid, name: this.freeName(name, uid), seat: false, ready: false, online: true, offlineAt: null };
      if (avatar) users[uid].avatar = avatar;
    }
    this.settle(now);
    return OK;
  }

  /** 用户的最后一个连接断开。不立即移除，进入断线宽限期。 */
  disconnect(uid: string, now: number): void {
    const user = this.s.users[uid];
    if (!user || !user.online) return;
    user.online = false;
    user.offlineAt = now;
    this.settle(now);
  }

  // ================= 用户操作 =================

  act(uid: string, action: Action, now: number): Result {
    const user = this.s.users[uid];
    if (!user) return fail("not_allowed");
    const res = this.dispatch(user, action, now);
    if (res.ok) this.settle(now);
    return res;
  }

  private dispatch(user: User, action: Action, now: number): Result {
    if (GAME_ACTIONS.has(action.a)) {
      const g = this.s.game;
      const ga = action as Extract<Action, { g: string }>;
      // 对局 ID 与状态序号必须匹配，否则说明是过期或重复的请求
      if (!g || !this.active || ga.g !== g.id || ga.seq !== g.seq) return fail("stale");
      if (!this.isAlive(user.id)) return fail("not_allowed");
    }
    switch (action.a) {
      case "join":
        return this.join(user);
      case "leave":
        return this.leave(user, now);
      case "ready":
        return this.ready(user, action.on === true);
      case "rename":
        return this.rename(user, action.name);
      case "play_again":
        return this.playAgain(user);
      case "chat":
        return this.sendChat(user, action.text);
      case "clear_chat":
        return this.clearChat(user);
      case "set_avatar":
        return this.setAvatar(user, action);
      case "set_mode":
        return this.setMode(user, action.mode);
      case "set_skin":
        return this.setSkin(user, action.skin);
      case "set_undercover":
        return this.setUndercover(user, action.count);
      case "set_option":
        return this.setOption(user, action.key, action.value);
      case "confirm_word":
        return this.confirm(user, "WORD_REVEAL");
      case "end_discussion":
        return this.confirm(user, "DISCUSSING");
      case "describe":
        return this.describe(user, action.text, now);
      case "vote":
        return this.vote(user, action.target);
      case "guess":
        return this.guess(user, action.text, now);
      default:
        return fail("bad_request");
    }
  }

  private join(user: User): Result {
    if (this.active) return fail("not_allowed");
    if (user.seat) return OK;
    if (this.seated().length >= MAX_PLAYERS) return fail("full");
    user.seat = true;
    user.ready = false;
    // 把刚入座的人挪到名单末尾：名单的先后就是入座的先后，
    // 序号按入座顺序排，后入座的人不会挤到已入座玩家前面
    delete this.s.users[user.id];
    this.s.users[user.id] = user;
    return OK;
  }

  private leave(user: User, now: number): Result {
    if (!user.seat) return OK;
    user.seat = false;
    user.ready = false;
    this.removeFromGame([user.id], "quit", now);
    return OK;
  }

  private ready(user: User, on: boolean): Result {
    if (!user.seat || (this.s.phase !== "LOBBY" && this.s.phase !== "COUNTDOWN")) return fail("not_allowed");
    user.ready = on;
    return OK;
  }

  private rename(user: User, raw: string): Result {
    // 当前对局的参赛者（含已淘汰）在对局结束前不能改名
    if (this.active && this.player(user.id)) return fail("not_allowed");
    const name = normalizeName(raw);
    if (!name) return fail("name_invalid");
    if (this.nameTaken(name, user.id)) return fail("name_taken");
    user.name = name;
    return OK;
  }

  private playAgain(user: User): Result {
    if (this.s.phase !== "GAME_RESULT") return fail("stale");
    if (!user.seat) return fail("not_allowed");
    this.toLobby();
    return OK;
  }

  /** 更换头像。纯装饰，不影响对局，所以任何时候都可以换 */
  private setAvatar(user: User, raw: unknown): Result {
    const avatar = normalizeAvatar(raw);
    if (!avatar) return fail("bad_request");
    if (avatar.emoji === null && avatar.color === null) delete user.avatar;
    else user.avatar = avatar;
    return OK;
  }

  /**
   * 修改游戏设置。没有房主，所以规则是：只有入座玩家能改，且只能在大厅或结算阶段改
   *（倒计时与对局中不能改，避免开局瞬间或对局中途被人改动）。每次修改都发系统消息，所有人可见。
   */
  private setOption(user: User, key: OptionKey, value: number): Result {
    const option = Object.hasOwn(GAME_OPTIONS, key) ? GAME_OPTIONS[key] : undefined;
    if (!option || !option.choices.includes(value)) return fail("bad_request");
    if (!this.canConfigure(user)) return fail("not_allowed");
    if (this.settings()[key] === value) return OK;
    this.s.settings = { ...this.s.settings, [key]: value };
    this.system(`${user.name} 把${option.label}改成了 ${formatDuration(value)}`);
    return OK;
  }

  private canConfigure(user: User): boolean {
    return user.seat && (this.s.phase === "LOBBY" || this.s.phase === "GAME_RESULT");
  }

  /** 切换玩法模式，权限与修改游戏设置相同 */
  private setMode(user: User, mode: GameMode): Result {
    if (!Object.hasOwn(GAME_MODES, mode)) return fail("bad_request");
    if (!this.canConfigure(user)) return fail("not_allowed");
    if (this.mode() === mode) return OK;
    this.s.mode = mode;
    this.system(`${user.name} 把玩法改成了「${GAME_MODES[mode].label}模式」`);
    return OK;
  }

  /** 换皮肤：所有人的界面一起变。权限与修改游戏设置相同 */
  private setSkin(user: User, skin: Skin): Result {
    if (!Object.hasOwn(SKINS, skin)) return fail("bad_request");
    if (!this.canConfigure(user)) return fail("not_allowed");
    if (this.skin() === skin) return OK;
    this.s.skin = skin;
    this.system(`${user.name} 把皮肤换成了「${SKINS[skin].label}」`);
    return OK;
  }

  /** 清空所有人的聊天记录。只能在没有对局进行时用，权限与修改游戏设置相同 */
  private clearChat(user: User): Result {
    if (!this.canConfigure(user)) return fail("not_allowed");
    this.purgeChat = true;
    this.chat = [];
    this.system(`${user.name} 清空了聊天记录`);
    return OK;
  }

  /** 设置卧底人数（0 为自动），权限与修改游戏设置相同 */
  private setUndercover(user: User, count: number): Result {
    if (!(UNDERCOVER_CHOICES as readonly number[]).includes(count)) return fail("bad_request");
    if (!this.canConfigure(user)) return fail("not_allowed");
    if ((this.s.undercover ?? 0) === count) return OK;
    this.s.undercover = count;
    this.system(`${user.name} 把卧底人数改成了${count === 0 ? "自动" : ` ${count} 人`}`);
    return OK;
  }

  /** 决定这一局实际的身份配置。只有随机模式才消耗随机数 */
  private pickVariant(playerCount: number): Variant {
    const blankOk = playerCount >= BLANK_MIN_PLAYERS;
    const mode = this.mode();
    if (mode === "blank") return blankOk ? "blank" : "classic";
    if (mode === "random") {
      // 「平民无词」是彩蛋，只有约一成的机会；其余在可用的配置里平分
      const r = this.deps.random();
      if (r < RULES.nowordChance) return "noword";
      return blankOk && r < RULES.nowordChance + (1 - RULES.nowordChance) / 2 ? "blank" : "classic";
    }
    return "classic";
  }

  private sendChat(user: User, raw: string): Result {
    const ch = this.chatChannel(user.id);
    if (!ch) return fail("not_allowed");
    const text = normalizeText(raw, LIMITS.chatMax);
    if (!text) return fail("text_invalid");
    this.chat.push({ ch, kind: "user", uid: user.id, name: user.name, text });
    return OK;
  }

  private confirm(user: User, phase: Phase): Result {
    if (this.s.phase !== phase) return fail("stale");
    const g = this.s.game!;
    if (!g.confirms.includes(user.id)) g.confirms.push(user.id);
    return OK;
  }

  private describe(user: User, raw: string, now: number): Result {
    const { phase } = this.s;
    const g = this.s.game!;
    if (phase !== "DESCRIBING" && phase !== "TIE_DESCRIBING") return fail("stale");
    if (g.queue[0] !== user.id) return fail("not_allowed");
    const text = normalizeText(raw, LIMITS.descMax);
    if (!text) return fail("text_invalid");
    this.recordDesc(user.id, text);
    this.advanceSpeaker(now);
    return OK;
  }

  private vote(user: User, target: string | null): Result {
    const { phase } = this.s;
    const g = this.s.game!;
    if (phase !== "VOTING" && phase !== "TIE_VOTING") return fail("stale");
    // 每轮只能投一次，提交后不可修改
    if (user.id in g.ballots) return fail("not_allowed");
    if (target !== null && !this.legalTargets(user.id).includes(target)) return fail("not_allowed");
    g.ballots[user.id] = target;
    return OK;
  }

  private guess(user: User, raw: string, now: number): Result {
    if (this.s.phase !== "BLANK_GUESS") return fail("stale");
    if (this.s.game!.guesser !== user.id) return fail("not_allowed");
    const text = normalizeText(raw, LIMITS.guessMax);
    if (!text) return fail("text_invalid");
    this.resolveGuess(text, now);
    return OK;
  }

  // ================= 定时器 =================

  /** 定时器触发：处理所有已到期的事项 */
  tick(now: number): void {
    const { s } = this;
    const t = this.deps.timings;

    // 1. 断线超过宽限时间的用户：移除参赛资格并清理
    //    同一时刻到期的人一起处理、只判一次胜负：全员同时掉线（如服务重启）应判「终止」而不是某一方获胜
    const expired = Object.values(s.users).filter((u) => u.offlineAt !== null && now >= u.offlineAt + t.offlineGrace);
    for (const u of expired) delete s.users[u.id];
    this.removeFromGame(expired.map((u) => u.id), "offline", now);

    // 2. 大厅里迟迟不准备的玩家转为旁观，避免无房主时卡死
    if (s.phase === "LOBBY" && s.kickAt !== null && now >= s.kickAt) {
      const idle = this.seated().filter((u) => !(u.ready && u.online));
      for (const u of idle) u.seat = u.ready = false;
      if (idle.length) this.system(`${idle.map((u) => u.name).join("、")} 长时间未准备，已转为旁观`);
    }

    // 3. 阶段超时。新阶段从当前时间重新计时，所以即使定时器迟到也只推进一步，玩家不会被吞掉时间
    if (s.endsAt !== null && now >= s.endsAt) this.onPhaseTimeout(now);

    this.settle(now);

    // 4. 房间长期无人：清理上一局与聊天等临时数据
    if (s.idleSince !== null && now >= s.idleSince + t.idleCleanup) {
      s.game = null;
      s.idleSince = null;
      this.purgeChat = true;
    }
  }

  private onPhaseTimeout(now: number): void {
    switch (this.s.phase) {
      case "COUNTDOWN":
        if (this.canStart()) this.startGame(now);
        else this.setPhase("LOBBY", null, now);
        break;
      case "WORD_REVEAL":
        this.beginRound(now);
        break;
      case "DESCRIBING":
      case "TIE_DESCRIBING":
        this.recordDesc(this.s.game!.queue[0]!, null);
        this.advanceSpeaker(now);
        break;
      case "DISCUSSING":
        this.beginVoting("VOTING", now);
        break;
      case "VOTING":
      case "TIE_VOTING":
        this.tally(now);
        break;
      case "BLANK_GUESS":
        this.resolveGuess(null, now);
        break;
      case "ROUND_RESULT":
        this.beginRound(now);
        break;
      case "GAME_RESULT":
        this.toLobby();
        break;
      default:
        this.s.endsAt = null;
    }
  }

  // ================= 状态推进 =================

  /**
   * 每次状态变化后调用：检查「等待全员完成」类条件是否已满足并自动推进。
   * 所有自动流转都集中在这里，保证无房主时不会卡死。
   */
  private settle(now: number): void {
    const { s } = this;
    for (let i = 0; i < 16; i++) {
      const before = s.phase + (s.game?.seq ?? "");
      if (s.phase === "LOBBY" && this.canStart()) this.setPhase("COUNTDOWN", this.deps.timings.countdown, now);
      else if (s.phase === "COUNTDOWN" && !this.canStart()) this.setPhase("LOBBY", null, now);
      else if (s.phase === "WORD_REVEAL" && this.allConfirmed()) this.beginRound(now);
      else if (s.phase === "DISCUSSING" && this.allConfirmed()) this.beginVoting("VOTING", now);
      else if ((s.phase === "VOTING" || s.phase === "TIE_VOTING") && this.allVoted()) this.tally(now);
      if (before === s.phase + (s.game?.seq ?? "")) break;
    }
    this.updateKickTimer(now);
    const empty = Object.keys(s.users).length === 0;
    if (!empty) s.idleSince = null;
    else if (s.idleSince === null) s.idleSince = now;
  }

  private canStart(): boolean {
    const seated = this.seated();
    return (
      !this.active &&
      seated.length >= MIN_PLAYERS &&
      seated.length <= MAX_PLAYERS &&
      seated.every((u) => u.online && u.ready)
    );
  }

  private updateKickTimer(now: number): void {
    const { s } = this;
    const seated = this.seated();
    const readyCount = seated.filter((u) => u.ready && u.online).length;
    const waiting = s.phase === "LOBBY" && readyCount >= MIN_PLAYERS && readyCount < seated.length;
    if (!waiting) s.kickAt = null;
    else if (s.kickAt === null) s.kickAt = now + this.deps.timings.readyKick;
  }

  /** 在线的存活玩家是否都已确认（离线玩家不阻塞，由阶段计时兜底） */
  private allConfirmed(): boolean {
    const g = this.s.game!;
    const waiting = this.alive().filter((p) => this.s.users[p.id]?.online);
    return waiting.length > 0 && waiting.every((p) => g.confirms.includes(p.id));
  }

  private allVoted(): boolean {
    const g = this.s.game!;
    return this.alive().every((p) => p.id in g.ballots);
  }

  private setPhase(phase: Phase, duration: number | null, now: number): void {
    this.s.phase = phase;
    this.s.endsAt = duration === null ? null : now + duration;
    const g = this.s.game;
    if (g && g.result === null) {
      g.seq++;
      g.confirms = [];
    }
  }

  private toLobby(): void {
    this.s.phase = "LOBBY";
    this.s.endsAt = null;
    for (const u of Object.values(this.s.users)) u.ready = false;
  }

  private startGame(now: number): void {
    const { deps, s } = this;
    const mode = this.mode();
    const variant = this.pickVariant(this.seated().length);
    const seated = this.shuffle(this.seated());
    const table = { blank: 0, ...(variant === "blank" ? BLANK_TABLE : ROLE_TABLE)[seated.length]! };
    // 玩家指定了卧底人数：人数不够时自动减到允许的最大值
    if (s.undercover) table.undercover = Math.min(s.undercover, maxUndercover(seated.length, table.blank > 0));
    const { pair, index } = this.pickPair();
    const swap = deps.random() < 0.5;
    const players: GamePlayer[] = seated.map((u, i) => ({
      id: u.id,
      name: u.name,
      role: i < table.undercover ? "undercover" : i < table.undercover + table.blank ? "blank" : "civilian",
      alive: true,
      out: null,
    }));
    s.game = {
      id: deps.newId(),
      startedAt: now,
      endedAt: null,
      seq: 0,
      round: 0,
      // 按大厅里的座位顺序排列（序号与开局前一致），与身份无关
      players: this.seated().map((u) => players.find((p) => p.id === u.id)!),
      order: this.shuffle(players.map((p) => p.id)),
      words: { civilian: variant === "noword" ? "" : pair[swap ? 1 : 0], undercover: pair[swap ? 0 : 1] },
      mode,
      variant,
      queue: [],
      confirms: [],
      ballots: {},
      noElim: 0,
      rounds: [],
      result: null,
    };
    s.recent = [...s.recent, index].slice(-Math.min(RULES.recentPairs, Math.floor(deps.pairs.length / 2)));
    for (const u of Object.values(s.users)) u.ready = false;
    const lineup =
      mode === "random"
        ? "随机模式，身份配置保密，结束后揭晓"
        : `其中卧底 ${table.undercover} 人${table.blank ? `、白板 ${table.blank} 人` : ""}`;
    // （随机模式下不公布人数）
    this.system(`游戏开始！本局 ${players.length} 人，${lineup}。请查看自己的词语`);
    this.setPhase("WORD_REVEAL", deps.timings.reveal, now);
  }

  private pickPair(): { pair: WordPair; index: number } {
    const { pairs } = this.deps;
    const recent = new Set(this.s.recent);
    for (let i = 0; i < 32; i++) {
      const index = Math.floor(this.deps.random() * pairs.length);
      if (!recent.has(index) || i === 31) return { pair: pairs[index]!, index };
    }
    return { pair: pairs[0]!, index: 0 };
  }

  private beginRound(now: number): void {
    const g = this.s.game!;
    g.round++;
    g.rounds.push({ n: g.round, descs: [], votes: null, tie: null, eliminated: null, outcome: null });
    // 每轮重新随机发言顺序
    g.order = this.shuffle(g.order);
    g.queue = g.order.filter((id) => this.isAlive(id));
    this.system(`第 ${g.round} 轮描述开始`);
    this.setPhase("DESCRIBING", this.duration("describe"), now);
  }

  private recordDesc(pid: string, text: string | null): void {
    const tie = this.s.phase === "TIE_DESCRIBING";
    const name = this.player(pid)?.name ?? "";
    this.round.descs.push({ pid, text, tie });
    if (text !== null) this.chat.push({ ch: "public", kind: "desc", uid: pid, name, text });
    else this.system(`${name} 未在限时内描述，已跳过`);
  }

  /** 当前发言人结束（已描述 / 超时 / 离开），轮到下一位或进入下一阶段 */
  private advanceSpeaker(now: number): void {
    const g = this.s.game!;
    const tie = this.s.phase === "TIE_DESCRIBING";
    g.queue = g.queue.slice(1).filter((id) => this.isAlive(id));
    if (g.queue.length) this.setPhase(this.s.phase, this.duration("describe"), now);
    else if (tie) this.beginVoting("TIE_VOTING", now);
    else {
      this.system("描述结束，进入自由讨论");
      this.setPhase("DISCUSSING", this.duration("discuss"), now);
    }
  }

  private beginVoting(phase: "VOTING" | "TIE_VOTING", now: number): void {
    const g = this.s.game!;
    g.ballots = {};
    this.setPhase(phase, this.duration("vote"), now);
    this.system(phase === "VOTING" ? "讨论结束，开始投票" : "平票玩家补充描述结束，请在平票玩家中重新投票");
    this.autoAbstain();
  }

  /** 没有合法投票对象的玩家自动弃票（开始投票时，以及投票中途有人离开后都要检查） */
  private autoAbstain(): void {
    const g = this.s.game!;
    for (const p of this.alive()) {
      if (!(p.id in g.ballots) && this.legalTargets(p.id).length === 0) g.ballots[p.id] = null;
    }
  }

  /** 某玩家当前可以投给谁 */
  legalTargets(voter: string): string[] {
    const tie = this.s.phase === "TIE_VOTING" ? this.round.tie : null;
    return this.alive()
      .map((p) => p.id)
      .filter((id) => id !== voter && (!tie || tie.candidates.includes(id)));
  }

  /** 投票结算。只会在 VOTING / TIE_VOTING 阶段被调用一次，随后立即离开该阶段。 */
  private tally(now: number): void {
    const g = this.s.game!;
    const rec = this.round;
    const isTieVote = this.s.phase === "TIE_VOTING";
    const aliveIds = this.alive().map((p) => p.id);
    // 投给已离开玩家的票视为弃票
    const votes: VoteView[] = aliveIds.map((voter) => {
      const target = g.ballots[voter] ?? null;
      return { voter, target: target !== null && aliveIds.includes(target) ? target : null };
    });
    g.ballots = {};
    if (isTieVote) rec.tie!.votes = votes;
    else rec.votes = votes;

    const counts = new Map<string, number>();
    for (const v of votes) if (v.target) counts.set(v.target, (counts.get(v.target) ?? 0) + 1);
    const max = Math.max(0, ...counts.values());
    const top = g.order.filter((id) => counts.get(id) === max && max > 0);

    if (top.length > 1 && !isTieVote) {
      // 第一次平票：平票玩家依次补充描述后重新投票
      rec.tie = { candidates: top, votes: null };
      g.queue = [...top];
      this.system(`出现平票：${top.map((id) => this.player(id)!.name).join("、")}。请平票玩家依次补充描述`);
      this.setPhase("TIE_DESCRIBING", this.duration("describe"), now);
      return;
    }

    if (top.length === 1) {
      const out = this.player(top[0]!)!;
      rec.eliminated = out.id;
      rec.outcome = "eliminated";
      g.noElim = 0;
      if (out.role === "blank") {
        // 白板被投出：先给一次猜平民词的机会。猜词结束前仍算「在场」，
        // 这样看不到旁观频道（那里已出局的平民可能说出词语），其他人也都暂时禁言
        g.guesser = out.id;
        this.system(`${out.name} 被投票淘汰，身份是【白板】。白板有一次机会猜平民的词语，猜中直接获胜`);
        this.setPhase("BLANK_GUESS", this.deps.timings.guess, now);
        return;
      }
      out.alive = false;
      out.out = { round: g.round, reason: "voted" };
      this.system(`${out.name} 被投票淘汰，身份是【${ROLE_NAME[out.role]}】`);
    } else {
      rec.outcome = top.length > 1 ? "tie" : "abstain";
      g.noElim++;
      this.system(top.length > 1 ? "再次平票，本轮无人淘汰" : "全员弃票，本轮无人淘汰");
    }

    const win = this.checkWin(true);
    if (win) this.endGame(win.winner, win.reason, false, now);
    else this.setPhase("ROUND_RESULT", this.deps.timings.roundResult, now);
  }

  /** 白板猜词结束（猜了 / 超时 / 离开）。text 为 null 表示没有猜 */
  private resolveGuess(text: string | null, now: number): void {
    const g = this.s.game!;
    const p = this.player(g.guesser!)!;
    delete g.guesser;
    p.alive = false;
    p.out = { round: g.round, reason: "voted" };
    const correct = text !== null && g.words.civilian !== "" && wordKey(text) === wordKey(g.words.civilian);
    this.round.guess = { pid: p.id, text, correct };
    if (correct) {
      this.system(`${p.name} 猜平民的词语是「${text}」，猜对了！`);
      return this.endGame("blank", "blank_guess", false, now);
    }
    this.system(text === null ? `${p.name} 没有猜词` : `${p.name} 猜平民的词语是「${text}」，猜错了`);
    const win = this.checkWin(true);
    if (win) this.endGame(win.winner, win.reason, false, now);
    else this.setPhase("ROUND_RESULT", this.deps.timings.roundResult, now);
  }

  /**
   * 胜负判定（全项目唯一入口）。白板是独立的第三方，不计入任何一方的人数。
   * @param afterVote 是否在一轮投票结算之后；轮数上限与连续无淘汰只在此时检查
   */
  private checkWin(afterVote: boolean): { winner: Winner; reason: EndReason } | null {
    const g = this.s.game!;
    // 正在猜词的白板已经被投出，不算在场
    const alive = this.alive().filter((p) => p.id !== g.guesser);
    const undercover = alive.filter((p) => p.role === "undercover").length;
    const civilian = alive.filter((p) => p.role === "civilian").length;
    if (alive.length === 0) return { winner: "aborted", reason: "no_players" };
    if (g.players.some((p) => p.role === "blank")) {
      // 带白板的局：平民要把卧底和白板都投出去；不限轮数；平民不比「坏人」多就输
      const blank = alive.length - undercover - civilian;
      if (undercover + blank === 0) return { winner: "civilian", reason: "undercover_out" };
      if (civilian <= undercover + blank) {
        return undercover > 0 ? { winner: "undercover", reason: "civilians_down" } : { winner: "blank", reason: "blank_last" };
      }
      if (afterVote && g.noElim >= RULES.maxNoElimination) return { winner: "draw", reason: "no_elimination" };
      return null;
    }
    if (undercover === 0) return { winner: "civilian", reason: "undercover_out" };
    const civiliansDown = g.players.length === 3 ? undercover >= civilian : civilian <= 2;
    if (civiliansDown) return { winner: "undercover", reason: "civilians_down" };
    if (afterVote && g.round >= maxVoteRounds(g.players.length)) return { winner: "undercover", reason: "round_limit" };
    if (afterVote && g.noElim >= RULES.maxNoElimination) return { winner: "draw", reason: "no_elimination" };
    return null;
  }

  private endGame(winner: Winner, reason: EndReason, forfeit: boolean, now: number): void {
    const g = this.s.game!;
    // 还在猜词的白板已经被投出，不算活到最后
    if (g.guesser) {
      const p = this.player(g.guesser)!;
      p.alive = false;
      p.out = { round: g.round, reason: "voted" };
      delete g.guesser;
    }
    // 白板获胜：猜中平民词，或在分出胜负时仍然在场
    const blankAlive = this.alive().some((p) => p.role === "blank");
    const blankWon = winner === "blank" || ((winner === "civilian" || winner === "undercover") && blankAlive);
    g.result = { winner, reason, forfeit, ...(blankWon ? { blankWon } : {}) };
    g.endedAt = now;
    g.queue = [];
    g.confirms = [];
    g.ballots = {};
    for (const u of Object.values(this.s.users)) u.ready = false;
    const text: Record<Winner, string> = {
      civilian: "游戏结束，平民获胜！",
      undercover: "游戏结束，卧底获胜！",
      blank: "游戏结束，白板获胜！",
      draw: "游戏结束，平局",
      aborted: "所有玩家都已离开，本局终止",
    };
    this.system(text[winner] + (blankWon && winner !== "blank" ? "白板活到了最后，也算获胜" : ""));
    this.s.phase = "GAME_RESULT";
    this.s.endsAt = now + this.deps.timings.gameResult;
  }

  /**
   * 玩家主动退出或断线超时：取消其参赛资格。
   * 每个外部事件在单线程中完整执行，因此这里本身就是一个安全的状态转换点，
   * 可以立即重新检查胜负，不会打断其他转换。
   */
  private removeFromGame(uids: string[], reason: OutReason, now: number): void {
    // 正在猜词的白板离开：视为放弃猜词（已是被投票淘汰）
    const guesser = this.active ? this.s.game!.guesser : undefined;
    if (guesser && uids.includes(guesser)) this.resolveGuess(null, now);
    const leaving = uids.filter((id) => this.isAlive(id));
    if (!leaving.length) return;
    const g = this.s.game!;
    const describing = this.s.phase === "DESCRIBING" || this.s.phase === "TIE_DESCRIBING";
    const speaker = describing && leaving.includes(g.queue[0]!) ? g.queue[0]! : null;
    for (const uid of leaving) {
      const p = this.player(uid)!;
      p.alive = false;
      p.out = { round: g.round, reason };
      delete g.ballots[uid];
      this.system(`${p.name} ${reason === "quit" ? "退出了游戏" : "掉线超时"}，身份是【${ROLE_NAME[p.role]}】`);
    }
    g.confirms = g.confirms.filter((id) => !leaving.includes(id));

    const win = this.checkWin(false);
    if (win) return this.endGame(win.winner, win.reason, true, now);
    if (speaker) {
      this.round.descs.push({ pid: speaker, text: null, tie: this.s.phase === "TIE_DESCRIBING" });
      this.advanceSpeaker(now);
    } else {
      g.queue = g.queue.filter((id) => !leaving.includes(id));
    }
    // 投票中途有人离开，剩下的人可能已经没有可投的对象（如平票重投只剩一名候选人）
    if (this.s.phase === "VOTING" || this.s.phase === "TIE_VOTING") this.autoAbstain();
  }

  // ================= 工具 =================

  private system(text: string): void {
    this.chat.push({ ch: "public", kind: "system", uid: null, name: null, text });
  }

  private nameTaken(name: string, exceptUid: string): boolean {
    const key = name.toLowerCase();
    // 对局进行中，参赛者的名字即使本人已离开也不能被别人占用，防止冒充
    const players = this.active ? this.s.game!.players : [];
    return [...Object.values(this.s.users), ...players].some((u) => u.id !== exceptUid && u.name.toLowerCase() === key);
  }

  /** 极少数情况下（会话恢复时昵称已被占用）自动加数字后缀 */
  private freeName(name: string, uid: string): string {
    let candidate = name;
    for (let i = 2; this.nameTaken(candidate, uid); i++) {
      candidate = Array.from(name).slice(0, LIMITS.nameMax - String(i).length).join("") + i;
    }
    return candidate;
  }

  private shuffle<T>(items: readonly T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.deps.random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }
}
