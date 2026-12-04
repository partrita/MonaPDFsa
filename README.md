# MonaPDFsa

[![CI](https://github.com/partrita/MonaPDFsa/actions/workflows/ci.yml/badge.svg)](https://github.com/partrita/MonaPDFsa/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/partrita/MonaPDFsa?display_name=tag)](https://github.com/partrita/MonaPDFsa/releases)

> Only PDF Editor that I need, and it's free!

A high-performance, cross-platform desktop PDF viewer, mosaic/blackout redaction tool, and visual drag-and-drop PDF page organizer built with Rust's Tauri v2 and React + TypeScript + Tailwind CSS.

Fully supports Windows, macOS, and Linux.

## TODO

- [x] 이미 설정한 모자이크의 크기 변경 가능
- [x] 파일 저장전에는 모자이크와 블랙아웃, 화이트아웃의 위치를 변경 및 크기 변경을 드래그로 할 수 있게 하기
- [ ] 선택한 가림 영역을 방향키로 1pt씩 이동하고, Shift+방향키로 10pt씩 이동하며, Delete 키로 삭제
- [ ] 가림 편집과 페이지 관리에 실행 취소/재실행(Ctrl+Z / Ctrl+Shift+Z) 기록 적용
- [ ] PDF 파일을 앱 창으로 끌어다 놓아 바로 열고, 빈 화면에 최근 연 파일 목록 표시
- [ ] 저장하지 않은 변경이 있으면 파일 열기, 닫기, 앱 종료 전에 확인 경고 표시
- [ ] 가림 영역을 드래그하거나 크기를 조절할 때 위치와 크기(pt)를 실시간으로 표시하고, 정렬 가이드와 스냅 적용


---

## Screenshots

### 1. Mosaic redaction

<img src="screenshot/pdf_masaic.png" alt="Mosaic redaction" width="800">

Figure 1 shows mosaic mode. Drag on the page to mask text. The top area shows pixel blocks. Use the toolbar to select move, mosaic, blackout, or whiteout.

### 2. Blackout redaction

<img src="screenshot/pdf_censors.png" alt="Blackout list" width="800">

Figure 2 shows blackout mode. The black box hides text. The right panel lists all masks. It shows page, type, and size.

### 3. Page manager

<img src="screenshot/pdf_manager.png" alt="Page manager" width="800">

Figure 3 shows page manager. Drag cards to change order. Use icons to rotate, split, or delete. Set split points with the scissors icon and press "모두 분할" to save numbered PDF files. Press the blue button to save one merged PDF.

### 4. Size optimizer

<img src="screenshot/pdf_compressed.png" alt="Size optimizer" width="800">

Figure 4 shows size optimizer. Enter target size in MB. Use presets for 75%, 50%, or 25%. Press save to write new file.

---

## 🍏 macOS 설치 및 "손상됨" 오류 해결 가이드

Apple 개발자 유료 인증서로 공증(Notarization)되지 않은 앱을 인터넷에서 다운로드하여 설치할 경우, macOS Gatekeeper가 보안 격리 플래그(`com.apple.quarantine`)를 설정하여 아래와 같은 경고창을 표시합니다:

> “MonaPDFsa” is damaged and can’t be opened. You should move it to the Trash.

### 해결 방법
터미널(Terminal) 앱을 열고 아래 명령어를 실행하면 즉시 정상 실행됩니다:

```bash
# Applications 폴더에 설치된 MonaPDFsa 격리 속성 해제
xattr -cr /Applications/MonaPDFsa.app

# 또는 다운로드한 dmg 파일 자체의 격리 해제
xattr -d com.apple.quarantine MonaPDFsa.dmg
```


## Key Features

### 📁 통합 페이지 관리 (Page Organizer)

| 기능                       | 설명                                                               |  상태  |
| :------------------------- | :----------------------------------------------------------------- | :----: |
| 순서 변경              | 썸네일 카드로 페이지 순서를 자유롭게 재배치                        | ✅ 완료 |
| 다중 PDF & 이미지 병합 | PDF뿐만 아니라 JPG, PNG 이미지 파일을 추가하여 단일 PDF로 통합     | ✅ 완료 |
| 페이지 회전 (Rotate)   | 시계/반시계 방향으로 개별 또는 전체 페이지 90° 회전                | ✅ 완료 |
| 페이지 삭제 (Delete)   | 불필요한 페이지를 원클릭으로 제거                                  | ✅ 완료 |
| 분할 지점 설정 (Split) | 카드 하단 ✂️ 아이콘으로 분할 구분점을 지정하고 '모두 분할'로 번호가 붙은 여러 PDF 일괄 저장 | ✅ 완료 |
| 원스톱 병합 내보내기   | 재배치된 상태 그대로 단일 PDF 문서로 즉시 저장                     | ✅ 완료 |

### ✂️ PDF 분할 저장 (Split & Save)

페이지 관리 화면에서 분할 지점을 여러 곳에 표시한 뒤, 한 번에 PDF 파일로 나누어 저장할 수 있습니다.

1. **파일 추가**로 PDF를 불러옵니다. 여러 PDF와 이미지를 함께 추가할 수 있습니다.
2. 분할할 위치의 페이지 카드 아래에 있는 ✂️ 아이콘을 클릭합니다. 그 페이지 **바로 뒤**가 분할 지점이 되며, 썸네일에 `여기서 분할` 배지가 표시됩니다.
3. 분할 지점을 모두 표시하면 툴바에 **모두 분할 (N개 파일)** 버튼이 나타납니다. 이 버튼을 누릅니다.
4. 저장할 폴더를 선택하면 각 구간이 별도 PDF 파일로 자동 저장됩니다. 저장 폴더는 원본 파일이 있는 곳이 아니라 직접 선택한 곳입니다.

파일 이름은 첫 번째 페이지의 원본 파일 이름에 순번을 붙인 형식입니다. 예를 들어 `report.pdf`를 3구간으로 나누면 `report_1.pdf`, `report_2.pdf`, `report_3.pdf`가 만들어집니다. 같은 이름의 파일이 이미 있으면 번호를 건너뛰어 기존 파일을 덮어쓰지 않습니다. 각 파일에는 현재 페이지 순서와 회전 상태가 반영됩니다.

> 분할 지점이 하나도 없으면 **모두 분할** 버튼이 표시되지 않습니다. 분할 지점은 카드의 ✂️ 아이콘을 다시 클릭하면 해제할 수 있습니다.

### 🔲 영구 가림 처리 (Redaction & Text Sanitization)

| 기능                          | 설명                                                                                |  상태  |
| :---------------------------- | :---------------------------------------------------------------------------------- | :----: |
| 모자이크 가림 (Mosaic)    | 실시간 픽셀화 블록 모자이크 프리뷰 및 DeviceRGB XObject 스탬프 임베딩               | ✅ 완료 |
| 블랙아웃 / 화이트아웃     | 단색 검정/흰색 박스로 민감 정보 완전 은폐                                           | ✅ 완료 |
| OCR / 텍스트 선택 방지    | 가림 영역 내부의 PDF 텍스트 연산자 및 어노테이션을 파기하여 복사/검색/OCR 원천 차단 | ✅ 완료 |
| 마우스 휠 스크롤 이동     | 버튼 클릭 없이 마우스 스크롤만으로 부드러운 페이지 전환                            | ✅ 완료 |
| 가림 상태 유지 용량 압축  | 가림 작업 중 저장하지 않고 용량 최적화를 실행해도 편집 내용이 보존되어 함께 저장    | ✅ 완료 |
| Rosé Pine Dawn 고대비 UI  | 테마 전반 버튼 시인성 개선 및 명확한 테두리/비활성 상태 대비 확보                   | ✅ 완료 |
| Retina High-DPI 정밀 보정 | macOS Retina 화면에서도 1:1 완벽한 좌표 및 크기 일치 보장                           | ✅ 완료 |

### ⚡ 대용량 문서 성능 최적화 (100+ Pages Optimization)

- 단일 인스턴스 재사용 (`generateThumbnailsBatch`): 기존의 페이지별 중복 Base64 디코딩 및 Document 초기화를 제거하고, 단일 Document 인스턴스로 일괄 렌더링합니다.
- 메모리 및 CPU 오버헤드 감소: 100페이지 이상 문서 로드 시 불필요한 가비지 컬렉션(GC) 스파이크를 방지합니다.

#### 벤치마크 비교 (100페이지 기준)
| 방식 | 소요 시간 | 비고 |
| :--- | :---: | :--- |
| 기존 방식 (N회 개별 로드) | ~1.86 ms / decode loop | 매 페이지마다 Base64 전체 디코딩 및 문서 파싱 |
| 최적화 방식 (`generateThumbnailsBatch`) | ~0.69 ms | 단일 인스턴스로 일괄 처리 (2.7배 이상 고속화, 63% 단축) |

---

## 🧪 로컬 테스트 및 빌드 방법

### 1. 단위 및 무결성 테스트
```bash
# 프론트엔드 및 데이터 무결성 테스트 실행 (15개 항목)
npm test

# Rust 코어 엔진(monapdfsa-core) 테스트 실행
npm run test:rust
# 또는 cargo로 직접 실행
cargo test --workspace
```

### 2. 빌드 및 타입 검사 테스트
```bash
# TypeScript 타입 검사 및 Vite 번들링 빌드 테스트
npm run build
```

### 3. CLI 및 벤치마크 로컬 테스트
```bash
# 썸네일 생성 성능 벤치마크 측정
node tests/benchmark_thumbnails.mjs

# Rust 기반 모자이크/가림 처리 샘플 CLI 테스트 실행
npm run redact:example

# 테스트용 샘플 PDF 문서 생성
npm run sample:generate
```

### 4. 로컬 데스크톱 앱 실행 및 패키징 빌드
```bash
# Tauri 데스크톱 개발 모드 실행 (핫 리로드 지원)
cargo tauri dev

# 로컬 환경 플랫폼 배포 바이너리 패키징 빌드
cargo tauri build
```

---

## 🚀 GitHub Actions CI / Release 파이프라인

본 저장소의 워크플로우는 다음과 같이 분리되어 동작합니다:

1. 태그 없는 일반 `push` / `pull_request` ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)):
   - `main` 브랜치에 코드가 push되거나 PR이 생성되면 실행됩니다.
   - 빌드 테스트 전용: 단위 테스트(Node.js & Rust)를 수행하고 크로스 플랫폼(Windows, macOS, Linux) 앱 빌드를 검증하여 아티팩트로 저장합니다 (릴리스는 작성되지 않음).

2. 버전 태그 지정 후 `push` 시 자동 릴리스 ([`.github/workflows/release.yml`](.github/workflows/release.yml)):
   - `v*` 형식의 Git Tag를 생성하고 push하면 GitHub Releases가 자동으로 작성 및 발행됩니다.
   - 사전 테스트 검증 후 Windows(`.exe`/`.msi`), macOS(`.dmg`), Linux(`.deb`/`.AppImage`) 설치 바이너리를 자동 빌드하여 Release에 첨부합니다.

```bash
# 릴리스 발행 예시:
# 1. 버전 태그 생성
git tag v0.1.0

# 2. 원격 저장소로 태그 푸시 (릴리스 자동 생성 트리거)
git push origin v0.1.0
```
