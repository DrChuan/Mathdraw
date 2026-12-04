import { useRef, useState, type PointerEvent } from "react";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { invoke } from "@tauri-apps/api/core";
import { errorText, loadImage, raster } from "./domain";
import { MathText } from "./math";
import { ToolWindow } from "../../src/ToolWindow";
import "../../src/image-recognition.css";
import { textFromOcr, type Region } from "./ocr-text";

type Settings = { region: string; workspace: string; ocrModel: string; textModel?: string; configured: boolean };
type Box = [number, number, number, number];

export function Recognition({ close, use, backend = "question", focusRequest }: {
  close: () => void;
  use?: (text: string) => void;
  backend?: "question" | "drawing";
  focusRequest?: number;
}) {
  const [image, setImage] = useState<HTMLImageElement>();
  const [crop, setCrop] = useState<Box>();
  const [pickingCrop, setPickingCrop] = useState(false);
  const [regions, setRegions] = useState<Region[]>([]);
  const [text, setText] = useState("");
  const [original, setOriginal] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [settings, setSettings] = useState<Settings>();
  const [key, setKey] = useState("");
  const generation = useRef(0);
  const start = useRef<[number, number] | null>(null);

  const dismiss = () => { generation.current++; close(); };
  async function pick(clipboard: boolean, textTarget?: HTMLTextAreaElement) {
    if (busy || loading) return;
    const ticket = ++generation.current;
    setLoading(true);
    setStatus("");
    try {
      const data = await invoke<string | null>(clipboard ? "recognition_paste_image" : "recognition_choose_image")
        .catch(async error => {
          if (!textTarget) throw error;
          const pasted = await readText().catch(() => "");
          if (!pasted) throw error;
          if (ticket === generation.current && textTarget.isConnected) {
            textTarget.setRangeText(pasted, textTarget.selectionStart, textTarget.selectionEnd, "end");
            setText(textTarget.value);
          }
          return null;
        });
      if (!data) return;
      const decoded = await loadImage(data);
      if (decoded.naturalWidth > 12000 || decoded.naturalHeight > 12000 || decoded.naturalWidth * decoded.naturalHeight > 16_000_000)
        throw Error("图片过大，请先裁剪题干");
      if (ticket !== generation.current) return;
      setImage(decoded);
      setCrop(undefined);
      setRegions([]);
      setText("");
      setOriginal("");
      setWarnings([]);
      setPickingCrop(false);
    } catch (e) { if (ticket === generation.current) setStatus(errorText(e)); }
    finally { if (ticket === generation.current) setLoading(false); }
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    if (!start.current || !image) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * image.naturalWidth);
    const y = Math.round(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) * image.naturalHeight);
    const [a, b] = start.current;
    setCrop([Math.min(a, x), Math.min(b, y), Math.abs(a - x), Math.abs(b - y)]);
  }

  async function recognize() {
    if (!image || busy || loading) return;
    const ticket = ++generation.current;
    setBusy(true);
    setStatus("正在识别题文与公式…");
    try {
      const box = crop && crop[2] > 3 && crop[3] > 3 ? crop : undefined;
      const data = raster(image, ...(box ?? []));
      if (data.length > 6 * 1024 * 1024) throw Error("截图超过识别大小限制，请裁剪或压缩");
      const width = box?.[2] ?? image.naturalWidth, height = box?.[3] ?? image.naturalHeight;
      const reply = await invoke("recognition_call", backend === "drawing"
        ? { image: data, id: crypto.randomUUID(), stage: "text", prompt: "" }
        : { image: data });
      if (ticket !== generation.current) return;
      const result = textFromOcr(reply, width, height);
      setRegions(result.regions.map(({ box: [x, y, w, h], ...region }) => ({
        ...region, box: [x + (box?.[0] ?? 0), y + (box?.[1] ?? 0), w, h],
      })));
      setText(result.text);
      setOriginal(result.text);
      setWarnings(result.warnings);
      setStatus("识别完成，请核对题文与公式。");
    } catch (e) { if (ticket === generation.current) setStatus(errorText(e)); }
    finally { if (ticket === generation.current) setBusy(false); }
  }
  function position(box: Box) {
    if (!image) return {};
    return { left: `${box[0] / image.naturalWidth * 100}%`, top: `${box[1] / image.naturalHeight * 100}%`,
      width: `${box[2] / image.naturalWidth * 100}%`, height: `${box[3] / image.naturalHeight * 100}%` };
  }
  async function openSettings() {
    try { setKey(""); setSettings(await invoke<Settings>("recognition_settings")); } catch (e) { setStatus(errorText(e)); }
  }
  async function saveSettings(forget = false) {
    try {
      await invoke("recognition_save_settings", { settings, key: key.trim(), forget });
      setKey("");
      setSettings(undefined);
      setStatus(forget ? "已移除 API Key。" : "百炼设置已保存。");
    } catch (e) { setStatus(errorText(e)); }
  }

  const modelField = backend === "drawing" ? "textModel" : "ocrModel";

  return <ToolWindow title="识别题目图片" layout="workspace" focusRequest={focusRequest} onClose={dismiss}>
    <div className="image-recognition" onPaste={e => {
      if (!e.clipboardData.types.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      void pick(true);
    }} onKeyDown={e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "v" || e.nativeEvent.isComposing) return;
      const target = e.target as Element;
      if (target.closest("input, [contenteditable]")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void pick(true, target.closest("textarea") ?? undefined);
    }}>
      <header>
        <button disabled={busy || loading} onClick={() => void pick(false)}>选择截图</button>
        <button disabled={busy || loading} onClick={() => void pick(true)}>粘贴截图</button>
        <button disabled={!image || busy} className={pickingCrop ? "active" : ""} onClick={() => setPickingCrop(!pickingCrop)}>{pickingCrop ? "在原图上拖出范围" : "裁剪截图"}</button>
        {crop && <button disabled={busy} onClick={() => setCrop(undefined)}>恢复整图</button>}
        <span className="recognition-spacer" />
        <button disabled={busy} onClick={() => void openSettings()}>百炼设置</button>
        {busy
          ? <button onClick={() => { generation.current++; setBusy(false); setStatus("已停止等待识别结果。"); }}>停止等待</button>
          : <button className="primary" disabled={!image || loading} onClick={() => void recognize()}>识别题文</button>}
      </header>
      <div className="image-recognition-grid">
        <section aria-label="原图">
          <strong>原图</strong>
          <div className="recognition-image">
            {image ? <div className={pickingCrop ? "source-image cropping" : "source-image"}
              onPointerDown={e => {
                if (!pickingCrop) return;
                const rect = e.currentTarget.getBoundingClientRect();
                start.current = [Math.round((e.clientX - rect.left) / rect.width * image.naturalWidth),
                  Math.round((e.clientY - rect.top) / rect.height * image.naturalHeight)];
                e.currentTarget.setPointerCapture(e.pointerId);
                move(e);
              }}
              onPointerMove={move} onPointerUp={() => { start.current = null; setPickingCrop(false); }}
              onPointerCancel={() => { start.current = null; setPickingCrop(false); }}>
              <img src={image.src} alt="题目截图" draggable={false} />
              {regions.map(region => <span className="ocr-region" key={region.id} style={position(region.box)} title={region.text} />)}
              {crop && <span className="crop-region" style={position(crop)} />}
            </div> : <p className="recognition-empty">按 Ctrl+V 粘贴截图，或选择图片文件。</p>}
          </div>
        </section>
        <section aria-label="识别文本">
          <strong>识别文本</strong>
          <textarea autoFocus aria-label="识别文本" value={text} placeholder="识别后可在这里校对文字和 LaTeX"
            onChange={e => setText(e.target.value)} />
        </section>
        <section aria-label="渲染结果">
          <strong>渲染结果</strong>
          <div className="recognition-rendered">{text ? <MathText text={text} /> : <p className="recognition-empty">编辑文本时实时更新。</p>}</div>
        </section>
      </div>
      {warnings.length > 0 && <details><summary>识别提示（{warnings.length}）</summary><ul>{warnings.map(w => <li key={w}>{w}</li>)}</ul></details>}
      <footer>
        <button disabled={!text.trim()} onClick={() => void writeText(text).then(() => setStatus("已复制全文。"), e => setStatus(errorText(e)))}>复制全文</button>
        <button disabled={!original || text === original} onClick={() => setText(original)}>恢复识别原文</button>
        <p role="status">{status}</p>
        <span className="recognition-spacer" />
        <button onClick={dismiss}>关闭</button>
        {use && <button className="primary" disabled={busy || !text.trim()} onClick={() => use(text)}>填入题干</button>}
      </footer>
      {settings && <ToolWindow title="百炼设置" onClose={() => setSettings(undefined)}>
        <div className="image-recognition-settings" onPaste={e => e.stopPropagation()} onKeyDown={e => {
          if (e.key.toLowerCase() === "v") e.stopPropagation();
        }}>
          <label>地域<select value={settings.region} onChange={e => setSettings({ ...settings, region: e.target.value })}>
            <option value="beijing">中国内地（北京）</option><option value="singapore">国际（新加坡）</option>
          </select></label>
          <label>工作空间（可选）<input value={settings.workspace} onChange={e => setSettings({ ...settings, workspace: e.target.value })} /></label>
          <label>正文识图模型<input value={settings[modelField] ?? ""} onChange={e => setSettings({ ...settings, [modelField]: e.target.value })} /></label>
          <label>API Key（仅保存到本机配置）<input type="password" value={key} autoComplete="off"
            placeholder={settings.configured ? "已配置，留空保留" : "输入百炼 API Key"} onChange={e => setKey(e.target.value)} /></label>
          {status && <p role="status">{status}</p>}
          <footer><button disabled={!settings.configured} onClick={() => void saveSettings(true)}>移除 API Key</button>
            <button onClick={() => void saveSettings()}>保存设置</button></footer>
        </div>
      </ToolWindow>}
    </div>
  </ToolWindow>;
}
