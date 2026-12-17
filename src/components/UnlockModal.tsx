import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Loader2, Lock } from 'lucide-react';
import { Modal } from './Modal';

interface UnlockModalProps {
  open: boolean;
  displayName: string;
  /** Called with the typed password. Throw an error to show it in the dialog. */
  onSubmit: (password: string) => Promise<void>;
  onClose: () => void;
}

export const UnlockModal: React.FC<UnlockModalProps> = ({ open, displayName, onSubmit, onClose }) => {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPassword('');
      setShow(false);
      setBusy(false);
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(password);
    } catch (e: any) {
      const code = e?.code;
      setError(
        code === 'invalidPassword'
          ? '비밀번호가 올바르지 않습니다.'
          : `잠금 해제 실패: ${e?.message ?? String(e)}`
      );
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title="암호화된 PDF 열기" subtitle={displayName} busy={busy} onClose={onClose}>
      <div className="p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-300">
          <Lock className="w-4 h-4 shrink-0" />
          <span>이 문서를 열려면 비밀번호가 필요합니다.</span>
        </div>
        <div className="relative">
          <input
            type={show ? 'text' : 'password'}
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
            placeholder="비밀번호"
            disabled={busy}
            className="w-full px-3.5 py-2 pr-10 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
            aria-label={show ? '비밀번호 숨기기' : '비밀번호 보기'}
          >
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          잊어버린 비밀번호는 복구할 수 없습니다. 비밀번호는 저장되거나 기록되지 않습니다.
        </p>
      </div>
      <div className="flex justify-end gap-2 px-5 py-3.5 bg-gray-50 dark:bg-gray-900/80 border-t border-gray-200 dark:border-gray-800">
        <button
          onClick={onClose}
          disabled={busy}
          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-800 disabled:opacity-40"
        >
          취소
        </button>
        <button
          onClick={() => void submit()}
          disabled={!password || busy}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-pine-600 hover:bg-pine-700 text-white disabled:bg-gray-200 disabled:text-gray-400"
        >
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>열기</span>
        </button>
      </div>
    </Modal>
  );
};
