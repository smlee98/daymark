# Daymark 로고

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./daymark-on-dark.png">
  <img src="./daymark-on-light.png" width="222" alt="Daymark">
</picture>

Daymark의 첫 글자 D에 달력 고리를 달았다. 오늘 할 일을 끝내면 한쪽 눈이 체크 표시로 바뀐다. 심볼은 배경색과 관계없이 파란색(`#3182f6`)과 흰색을 유지하고, 글자만 배경에 따라 바꾼다.

| 용도 | 파일 |
| --- | --- |
| 정적 심볼과 파비콘 | [SVG](../../frontend/app/icon.svg) · [투명 PNG 512 × 512](./daymark.png) |
| 소개 페이지와 포트폴리오 | [모션 SVG](./daymark-motion.svg) · [밝은 배경용 PNG](./daymark-on-light.png) · [어두운 배경용 PNG](./daymark-on-dark.png) |
| iOS 홈 화면 | [PNG 180 × 180](../../frontend/app/apple-icon.png) |

앱에서는 [Daymark 컴포넌트](../../frontend/components/shared/daymark.tsx)를 사용한다. 사이드바에는 기본형, 모바일 메뉴에는 심볼만 있는 `symbol`, 인증 화면에는 큰 `welcome`을 쓴다. [인사 동작](../../frontend/components/shared/daymark.module.css)은 로고가 나타날 때 한 번 재생하며, 동작 줄이기를 켠 환경에서는 정지한다.

독립 모션 SVG는 스타일이 내장된 배포용 사본이다. 원본 크기 비율을 유지하고, 심볼 옆에 이미 서비스명이 있으면 이미지의 대체 텍스트는 비운다.
