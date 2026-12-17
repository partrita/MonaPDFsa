import { getVersion } from '@tauri-apps/api/app';

export interface TechEntry {
  label: string;
  value: string;
  hint?: string;
}

export const APP_INFO = {
  name: 'MonaPDFsa',
  version: '0.3.0',
  license: 'MIT',
  author: 'Taeyoon Kim',
  github: 'https://github.com/partrita/MonaPDFsa',
} as const;

export async function getAppVersion(): Promise<string> {
  try {
    return await getVersion();
  } catch {
    return APP_INFO.version;
  }
}

export const ARCHITECTURE: TechEntry[] = [
  { label: 'Frontend', value: 'React + TypeScript' },
  { label: 'Build', value: 'Vite' },
  { label: 'Styling', value: 'TailwindCSS + PostCSS' },
  { label: 'Runtime', value: 'Tauri v2' },
  { label: 'Engine', value: 'Rust (edition 2021, MSRV 1.88)' },
  { label: 'PDF Core', value: 'monapdfsa-core (built on lopdf)' },
  { label: 'PDF Render', value: 'pdfjs-dist' },
  { label: 'Icons', value: 'lucide-react' },
];
