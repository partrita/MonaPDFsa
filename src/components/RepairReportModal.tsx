import React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Wrench } from 'lucide-react';
import type { RepairReport } from '../types';
import { Modal } from './Modal';

interface RepairReportModalProps {
  open: boolean;
  displayName: string;
  /** `offer` asks to start the repair. `report` shows the result. */
  stage: 'offer' | 'report';
  message?: string;
  report?: RepairReport;
  busy: boolean;
  error?: string | null;
  onRepair: () => void;
  onClose: () => void;
}

export const RepairReportModal: React.FC<RepairReportModalProps> = ({
  open,
  displayName,
  stage,
  message,
  report,
  busy,
  error,
  onRepair,
  onClose,
}) => (
  <Modal
    open={open}
    title={stage === 'offer' ? 'PDF 파일을 열 수 없습니다' : 'PDF 복구 결과'}
    subtitle={displayName}
    busy={busy}
    onClose={onClose}
  >
    <div className="p-5 space-y-3 text-xs">
      {stage === 'offer' ? (
        <>
          <div className="flex items-start gap-2 text-gray-700 dark:text-gray-200">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>파일이 손상되었습니다. 복구를 시도하면 읽을 수 있는 페이지만 새로 불러옵니다.</span>
          </div>
          {message && <p className="text-[11px] text-gray-500 dark:text-gray-400 break-all">{message}</p>}
        </>
      ) : (
        report && (
          <>
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
              <CheckCircle2 className="w-4 h-4" />
              <span>{report.recoveredPages}페이지를 복구했습니다.</span>
            </div>
            <p className="text-gray-600 dark:text-gray-300">건너뛴 객체: {report.skippedObjects}개</p>
            {report.warnings.length > 0 && (
              <ul className="list-disc list-inside space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                {report.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </>
        )
      )}
      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
    </div>
    <div className="flex justify-end gap-2 px-5 py-3.5 bg-gray-50 dark:bg-gray-900/80 border-t border-gray-200 dark:border-gray-800">
      <button
        onClick={onClose}
        disabled={busy}
        className="px-3.5 py-1.5 rounded-xl text-xs font-semibold border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-800 disabled:opacity-40"
      >
        {stage === 'offer' ? '취소' : '닫기'}
      </button>
      {stage === 'offer' && (
        <button
          onClick={onRepair}
          disabled={busy}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
          <span>복구 시도</span>
        </button>
      )}
    </div>
  </Modal>
);
