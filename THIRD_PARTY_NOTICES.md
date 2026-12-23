# Daymark · Third-party notices

Daymark의 코드 및 브랜드 사용 허가와 외부 구성 요소의 라이선스는 별개입니다. 이 목록은 주요 UI 자산의 출처를 안내하며, 프로젝트 전체에 오픈소스 라이선스를 부여하지 않습니다.

These notices identify the main UI assets. They do not grant a license to Daymark itself or replace the license files shipped with dependencies.

| Component | Source and notice |
| --- | --- |
| shadcn/ui | MIT · [Bundled notice](frontend/components/ui/LICENSE.md) |
| IBM Plex Sans Variable | SIL OFL 1.1 · IBM Corp. · `@fontsource-variable/ibm-plex-sans/LICENSE` |
| Pretendard Variable | SIL OFL 1.1 · Kil Hyung-jin · [Pretendard](https://github.com/orioncactus/pretendard) |
| Lucide React | ISC · Lucide Icons and Contributors · `lucide-react/LICENSE` |

The application loads its fonts from the installed packages. The Daymark symbol is an SVG drawn for this project, not an icon from the component library.

- [Frontend dependencies](frontend/package.json) · [Locked versions](frontend/package-lock.json)
- [Backend requirements](backend/requirements.txt)

빌드 결과나 컨테이너 이미지를 재배포하는 경우 실제로 포함한 패키지와 폰트의 저작권 고지 및 라이선스 전문을 별도로 점검하세요.
