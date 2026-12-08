import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./cloud.css";

const initial = { secretId: "", bucket: "", region: "", prefix: "" };
const fields = [
  ["secretId", "SecretId", ""],
  ["bucket", "存储桶全名（含 APPID）", "example-1250000000"],
  ["region", "地域", "ap-guangzhou"],
  ["prefix", "本账户的专用前缀", "mathtool/my-account"],
] as const;

export default function CloudSettings() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [config, setConfig] = useState(initial);
  const [secret, setSecret] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function show() {
    setStatus("");
    setSecret("");
    setBusy(true);
    dialog.current?.showModal();
    try {
      const existing = await invoke<typeof initial | null>("cloud_settings");
      setSaved(!!existing);
      setConfig(existing ? { secretId: existing.secretId, bucket: existing.bucket, region: existing.region, prefix: existing.prefix } : initial);
    } catch (error) { setStatus(String(error)); }
    finally { setBusy(false); }
  }

  async function save() {
    setStatus("");
    setBusy(true);
    try {
      const configToSave = Object.fromEntries(Object.entries(config).map(([key, value]) => [key, value.trim()]));
      await invoke("cloud_configure", { config: configToSave, secret: secret || null });
      window.dispatchEvent(new Event("cloud-account-changed"));
      setSaved(true);
      setSecret("");
      setStatus("连接成功，已保存同步设置。");
    } catch (error) { setStatus(String(error)); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" className="toolbox-cloud-button" onClick={() => void show()}>云同步</button>
    <dialog className="mathtool-cloud" ref={dialog} aria-label="云同步设置" onCancel={event => {
      if (busy) event.preventDefault();
    }}>
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <header><strong>云同步设置</strong><button type="button" disabled={busy} onClick={() => dialog.current?.close()}>关闭</button></header>
        <p>用本账户的专用凭据连接私有桶。同一账户的电脑填写同一个前缀。</p>
        <fieldset disabled={busy}>
          {fields.map(([key, label, placeholder]) => <label key={key}>{label}
            <input required autoComplete="off" spellCheck={false} value={config[key]} placeholder={placeholder}
              onChange={event => setConfig(current => ({ ...current, [key]: event.target.value }))} />
          </label>)}
          <label>SecretKey<input type="password" autoComplete="new-password" required={!saved} value={secret}
            placeholder={saved ? "留空沿用系统凭据" : ""} onChange={event => setSecret(event.target.value)} /></label>
          <button type="submit">连接并保存</button>
        </fieldset>
        {status && <p role="status">{status}</p>}
      </form>
    </dialog>
  </>;
}
