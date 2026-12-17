import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, ShieldAlert } from 'lucide-react';
import type { ProtectRule } from '../types';
import { Modal } from './Modal';

interface ProtectModalProps {
  open: boolean;
  current?: ProtectRule;
  onApply: (rule: ProtectRule | undefined) => void;
  onClose: () => void;
}

export const ProtectModal: React.FC<ProtectModalProps> = ({ open, current, onApply, onClose }) => {
  const [userPassword, setUserPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (open) {
      setUserPassword(current?.userPassword ?? '');
      setConfirm(current?.userPassword ?? '');
      setOwnerPassword(current?.ownerPassword ?? '');
      setShow(false);
    }
  }, [open, current]);

  const mismatch = confirm.length > 0 && confirm !== userPassword;
  const canApply = userPassword.length > 0 && userPassword === confirm;
  const inputCls =
    'w-full px-3.5 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500';

  return (
    <Modal open={open} title="PDF 암호 설정" subtitle="저장하는 PDF를 AES-256으로 암호화합니다" onClose={onClose}>
      <div className="p-5 space-y-3 text-xs">
        <label className="block space-y-1">
          <span className="font-semibold text-gray-700 dark:text-gray-300">열기 비밀번호</span>
          <input
            type={show ? 'text' : 'password'}
            value={userPassword}
            onChange={(e) => setUserPassword(e.target.value)}
            className={inputCls}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-semibold text-gray-700 dark:text-gray-300">비밀번호 확인</span>
          <input
            type={show ? 'text' : 'password'}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputCls}
          />
          {mismatch && <span className="text-red-600 dark:text-red-400">비밀번호가 일치하지 않습니다.</span>}
        </label>
        <label className="block space-y-1">
          <span className="font-semibold text-gray-700 dark:text-gray-300">소유자 비밀번호 (선택)</span>
          <input
            type={show ? 'text' : 'password'}
            value={ownerPassword}
            onChange={(e) => setOwnerPassword(e.target.value)}
            placeholder="비워 두면 임의의 값이 자동으로 사용됩니다"
            className={inputCls}
          />
        </label>
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="flex items-center gap-1.5 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
        >
          {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span>{show ? '비밀번호 숨기기' : '비밀번호 보기'}</span>
        </button>
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 p-3 text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>잊어버린 비밀번호는 복구할 수 없습니다. 비밀번호는 다음 저장 시에만 사용되며 디스크에 기록되지 않습니다.</span>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 px-5 py-3.5 bg-gray-50 dark:bg-gray-900/80 border-t border-gray-200 dark:border-gray-800">
        <div>
          {current && (
            <button
              onClick={() => {
                onApply(undefined);
                onClose();
              }}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-red-600 border border-red-300 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              암호 해제
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-800"
          >
            취소
          </button>
          <button
            disabled={!canApply}
            onClick={() => {
              onApply({
                userPassword,
                ownerPassword: ownerPassword.length > 0 ? ownerPassword : undefined,
              });
              onClose();
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-pine-600 hover:bg-pine-700 text-white disabled:bg-gray-200 disabled:text-gray-400"
          >
            적용
          </button>
        </div>
      </div>
    </Modal>
  );
};
