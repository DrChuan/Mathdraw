import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

let registration: { account: string; pending: Promise<void> } | undefined;

function registerAccount(account: string) {
  if (registration?.account === account) return;
  const attempt = invoke<void>("cloud_share_register");
  registration = { account, pending: attempt };
  void attempt.catch(() => {
    if (registration?.pending === attempt) registration = undefined;
  });
}

export function useCloudAccount() {
  const [account, setAccount] = useState("");
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const refresh = () => void invoke<string | null>("cloud_account").then(value => {
      if (active) {
        setAccount(value ?? "");
        if (value) registerAccount(value);
      }
    }).catch(console.error);
    refresh();
    window.addEventListener("focus", refresh);
    const connectionChanged = () => { registration = undefined; refresh(); };
    window.addEventListener("cloud-account-changed", connectionChanged);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("cloud-account-changed", connectionChanged);
    };
  }, []);
  return account;
}

export function useCloudWindowTitle(title: string) {
  const account = useCloudAccount();
  useEffect(() => {
    const label = account ? `${title} · ${account}` : title;
    document.title = label;
    if (isTauri()) void getCurrentWindow().setTitle(label).catch(console.error);
  }, [title, account]);
  return account;
}
