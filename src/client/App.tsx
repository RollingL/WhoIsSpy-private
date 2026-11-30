import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { AvatarChoice, SessionInfo } from "../shared/protocol";
import { getSession, postSession } from "./lib/api";
import { RoomConnection } from "./lib/connection";
import { saveNickname, savedNickname } from "./lib/hooks";
import { NameScreen } from "./NameScreen";
import { Room } from "./Room";
import { Button } from "./ui/kit";

const conn = new RoomConnection();

type Boot = "loading" | "name" | "room" | "error";

export function App() {
  const [boot, setBoot] = useState<Boot>("loading");
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const snap = useSyncExternalStore(conn.subscribe, conn.getSnapshot);

  // 昵称页上挑的头像：连上房间后发给服务端
  const [pendingAvatar, setPendingAvatar] = useState<AvatarChoice | null>(null);

  const enter = useCallback((name: string, avatar: AvatarChoice | null = null) => {
    saveNickname(name);
    setPendingAvatar(avatar);
    conn.start();
    setBoot("room");
  }, []);

  /** 启动流程：有会话直接进房间；会话丢失但记得昵称时自动重建；否则显示昵称界面 */
  const load = useCallback(async () => {
    setBoot("loading");
    try {
      const session = await getSession();
      setInfo(session);
      if (session.name) return enter(session.name);
      const remembered = savedNickname();
      if (remembered && !session.passcode) {
        const res = await postSession(remembered);
        if (res.ok) return enter(res.name);
      }
      setBoot("name");
    } catch {
      setBoot("error");
    }
  }, [enter]);

  useEffect(() => void load(), [load]);

  // 会话过期（服务端用关闭码告知）：回到启动流程
  useEffect(() => {
    if (snap.status === "unauthorized") {
      conn.stop();
      void load();
    }
  }, [snap.status, load]);

  const connected = boot === "room" && snap.view !== null && snap.status === "online";
  useEffect(() => {
    if (!connected || !pendingAvatar) return;
    setPendingAvatar(null);
    void conn.act({ a: "set_avatar", ...pendingAvatar });
  }, [connected, pendingAvatar]);

  if (boot === "name") return <NameScreen passcode={info?.passcode ?? false} onDone={enter} />;
  if (boot === "error") {
    return (
      <Centered>
        <p className="text-mute">无法连接服务器</p>
        <Button onClick={() => void load()}>重试</Button>
      </Centered>
    );
  }
  // 被其他窗口顶掉的连接不会自动重连：要排在房间界面之前判断，否则会一直停在旧画面上
  if (boot === "room" && snap.status === "replaced") {
    return (
      <Centered>
        <p className="text-lg font-semibold">已在其他窗口打开</p>
        <p className="text-mute text-sm">同一身份最多同时打开 3 个窗口</p>
        <Button onClick={() => conn.retryNow()}>在此处继续</Button>
      </Centered>
    );
  }
  if (boot === "room" && snap.view) return <Room conn={conn} snap={snap} />;
  if (boot === "room" && snap.status === "full") {
    return (
      <Centered>
        <p className="text-lg font-semibold">房间已满</p>
        <p className="text-mute text-sm">在线人数已达上限，有人离开后会自动进入</p>
      </Centered>
    );
  }
  return (
    <Centered>
      <p className="text-mute text-sm">正在连接…</p>
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="pt-safe pb-safe flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">{children}</div>;
}
