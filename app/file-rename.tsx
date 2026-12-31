"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RotateCcw, X } from "lucide-react";
import { assetStem, nameError } from "./settings";

// Keep the existing detail view open beneath the rename dialog, preserving
// the current playback position and expanded settings.
export function FileRename({
  title,
  fallback,
  hint,
  save,
  close,
}: {
  title: string;
  fallback: string;
  hint: string;
  save: (next: string) => Promise<void>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    field.current?.select();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const issue = nameError(value);
    if (issue) {
      setError(issue);
      field.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await save(assetStem(value));
      dialog.current?.close();
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "保存失败，请稍后重试",
      );
      setBusy(false);
    }
  }
  return (
    <dialog
      className="renameDialog"
      aria-labelledby="rename-title"
      ref={dialog}
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <div className="dialogHead">
        <h2 id="rename-title">重命名文件</h2>
        <button
          type="button"
          disabled={busy}
          aria-label="关闭重命名"
          className="glass"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </button>
      </div>
      <form onSubmit={submit}>
        <input
          ref={field}
          aria-label="文件名"
          value={value}
          placeholder="输入文件名"
          autoComplete="off"
          aria-invalid={!!error}
          readOnly={busy}
          dir="auto"
          onChange={(e) => {
            setValue(e.target.value);
            setError("");
          }}
        />
        {error ? (
          <p role="alert" className="danger">
            {error}
          </p>
        ) : (
          hint && <p>{hint}</p>
        )}
        <div className="row">
          {title !== fallback && (
            <button
              type="button"
              className="restoreName"
              disabled={busy}
              onClick={() => {
                setValue(fallback);
                setError("");
                field.current?.focus();
              }}
            >
              <RotateCcw />
              恢复默认
            </button>
          )}
          <button
            type="button"
            className="glass"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            取消
          </button>
          <button
            className="glass primary"
            disabled={busy || !value.trim() || assetStem(value) === title}
          >
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
