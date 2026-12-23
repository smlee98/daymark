/** @type {import('next').NextConfig} */

// 브라우저는 Next.js(:3000)만 접근하고, /api/* 는 docker 네트워크 내부의
// FastAPI(backend:8000)로 서버사이드 프록시한다 (nginx/CORS 불필요).
// rewrites destination은 build 시점에 고정되므로, 값 변경 시 재빌드가 필요하다.
const backend = process.env.BACKEND_INTERNAL_URL || "http://backend:8000";

const nextConfig = {
  output: "standalone",
  // 보고서 생성은 LLM 호출로 수십 초~수 분 걸릴 수 있다. rewrites 프록시 기본 타임아웃
  // (약 30초)을 넘으면 백엔드는 끝까지 처리(200)하지만 프록시가 먼저 끊어 브라우저에 500이
  // 떨어진다. 백엔드 LLM 타임아웃(180초)보다 길게 잡아 그 사이 502/200을 그대로 전달한다.
  experimental: {
    proxyTimeout: 200_000,
  },
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${backend}/api/:path*` },
    ];
  },
};

module.exports = nextConfig;
