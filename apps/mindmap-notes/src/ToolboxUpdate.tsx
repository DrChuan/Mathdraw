import { useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { checkUpdateSources } from "./toolboxUpdateSources";

type Offer = { rid: number; currentVersion: string; version: string; body?: string | null };
type Progress = { event: "download"; received: number; total?: number } | { event: "install" };

const release = (offer: Offer | null) => {
  if (offer) void invoke("toolbox_dismiss_update", { rid: offer.rid }).catch(() => {});
};

export default function ToolboxUpdate({ onBusy }: { onBusy: (busy: boolean) => void }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const current = useRef<Offer | null>(null);
  const checking = useRef(false);
  const [isChecking, setIsChecking] = useState(false);
  const installing = useRef(false);
  const started = useRef(false);
  const mounted = useRef(false);

  async function check(manual: boolean) {
    if (checking.current || installing.current) return;
    checking.current = true;
    setIsChecking(true);
    if (manual) { setNotice("正在检查更新…"); setError(""); }
    try {
      const next = await checkUpdateSources(source => invoke<Offer | null>("toolbox_check_update", { source }));
      if (!mounted.current) { release(next); return; }
      release(current.current);
      current.current = next;
      setOffer(next);
      setNotice(next || !manual ? "" : "已访问的更新源暂无新版本。");
    } catch (cause) {
      if (manual && mounted.current) {
        setNotice("暂时无法检查更新。");
        setError(String(cause));
      }
    } finally {
      checking.current = false;
      if (mounted.current) setIsChecking(false);
    }
  }

  useEffect(() => {
    if (!isTauri()) return;
    mounted.current = true;
    let active = true;
    let stop: (() => void) | undefined;
    void listen("toolbox-check-update", () => void check(true)).then(unlisten => {
      if (!active) return unlisten();
      stop = unlisten;
      if (!started.current) { started.current = true; void check(false); }
    }).catch(console.error);
    return () => { active = false; mounted.current = false; stop?.(); release(current.current); };
  }, []);

  function dismiss() {
    if (installing.current) return;
    release(current.current);
    current.current = null;
    setOffer(null);
    setNotice("");
    setError("");
  }

  async function install() {
    if (!current.current || checking.current || installing.current) return;
    const { rid } = current.current;
    installing.current = true;
    onBusy(true);
    setError("");
    setProgress({ event: "download", received: 0 });
    const channel = new Channel<Progress>();
    channel.onmessage = setProgress;
    try {
      await invoke("toolbox_install_update", { rid, progress: channel });
    } catch (cause) {
      setError(String(cause));
      setProgress(null);
      installing.current = false;
      onBusy(false);
    }
  }

  if (!offer && !notice) return null;
  const status = progress?.event === "install" ? "正在安装并重启工具箱…" :
    progress?.event === "download" ? progress.total
      ? `正在下载 ${Math.min(100, Math.round(progress.received / progress.total * 100))}%`
      : `正在下载 ${(progress.received / 1048576).toFixed(1)} MB`
    : "";
  return <div className="toolbox-update-overlay">
    <section className="toolbox-update" role="dialog" aria-modal="true" aria-label="工具箱更新">
      <h2>{offer ? `数学工具箱 ${offer.version}` : "检查更新"}</h2>
      {offer ? <>
        <p>当前版本 {offer.currentVersion}。更新会一起安装四个子工具。请先保存并退出已打开的子工具。</p>
        {offer.body && <p className="toolbox-update-notes">{offer.body}</p>}
      </> : <p role="status">{notice}</p>}
      {status && <p role="status">{status}</p>}
      {error && <p className="toolbox-status" role="alert">{error}</p>}
      <div className="toolbox-update-actions">
        <button disabled={!!progress} onClick={dismiss}>{offer ? "稍后" : "关闭"}</button>
        {offer && <button className="toolbox-update-primary" disabled={!!progress || isChecking} onClick={() => void install()}>
          {error ? "重试更新" : "下载并更新"}
        </button>}
      </div>
    </section>
  </div>;
}
