"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { AccountLink, AuthNotice, AuthScreen, AUTHENTICATED_HOME, type SessionResult } from "@/features/auth/components/auth-screen";
import { api, getJwt, saveJwt } from "@/lib/api";
import { socialProviderLabels, type SocialProvider } from "@/features/auth/lib/social-auth";

type CallbackResult = ({ action: "login" } & SessionResult) | { action: "link" };

const cancelled = Symbol("cancelled");

async function complete(provider: SocialProvider) {
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(window.history.state, "", window.location.pathname);

  const codes = params.getAll("code");
  const states = params.getAll("state");
  if (params.get("error") === "access_denied") throw cancelled;
  if (params.has("error") || codes.length !== 1 || states.length !== 1 || !codes[0] || !states[0]) {
    throw new Error("No authorization to finish");
  }

  return api<CallbackResult>(`/auth/social/${provider}/complete`, {
    method: "POST",
    body: JSON.stringify({ code: codes[0], state: states[0] }),
    cache: "no-store",
  });
}

function failureMessage(provider: SocialProvider, error?: unknown) {
  const label = socialProviderLabels[provider];
  const { status, data } = (error ?? {}) as { status?: number; data?: { detail?: { code?: string } } };
  if (status === 401 && data?.detail?.code === "social_not_linked") {
    return {
      title: label + " 계정을 먼저 연결해 주세요",
      message: "기존 아이디와 비밀번호로 로그인한 뒤 내 계정의 소셜 로그인에서 ‘" + label + " 연결’을 선택해 주세요.",
      unlinked: true,
    };
  }
  if (error === cancelled) {
    return { title: label + " 인증을 취소했어요", message: "계정은 변경되지 않았어요." };
  }
  if (status === 400 || status === 422) {
    return { title: "인증 요청이 만료됐어요", message: "인증을 시작한 브라우저에서 다시 시도해 주세요." };
  }
  if (status === 502) {
    return { title: label + " 인증을 확인하지 못했어요", message: "잠시 후 다시 시도해 주세요. 문제가 계속되면 관리자에게 서버 시간과 인증 설정 확인을 요청해 주세요." };
  }
  if (status === 429) {
    return { title: "잠시 후 다시 시도해 주세요", message: "인증 요청이 너무 많아요." };
  }
  if (status === 401 || status === 403) {
    return { title: "로그인 정보를 다시 확인해 주세요", message: "인증을 시작한 주소에서 기존 계정으로 다시 로그인해 주세요." };
  }
  return { title: label + " 인증을 마치지 못했어요", message: "로그인 화면이나 내 계정에서 다시 시작해 주세요." };
}

export default function SocialCallback({ provider }: { provider: SocialProvider }) {
  const router = useRouter();
  const request = useRef<Promise<CallbackResult> | undefined>(undefined);
  const [failure, setFailure] = useState<ReturnType<typeof failureMessage>>();

  useEffect(() => {
    let current = true;
    // Retain the same in-flight exchange through StrictMode's effect replay.
    request.current ??= complete(provider);
    void request.current.then((result) => {
      if (!current) return;
      if (result.action === "link") {
        router.replace("/account#social-login");
      } else if (result.action === "login" && result.access_token) {
        saveJwt(result.access_token);
        router.replace(AUTHENTICATED_HOME);
      } else {
        setFailure(failureMessage(provider));
      }
    }).catch(error => { if (current) setFailure(failureMessage(provider, error)); });
    return () => { current = false; };
  }, [provider, router]);

  return (
    <AuthScreen title={failure?.title ?? `${socialProviderLabels[provider]} 계정 확인`}
      description={failure?.message}
      footer={failure && <>
        <AccountLink href={failure.unlinked ? "/login?connect=" + provider : "/login"} prefetch={false}>
          {failure.unlinked ? "아이디와 비밀번호로 로그인" : "로그인으로 돌아가기"}
        </AccountLink>
        {getJwt() && <AccountLink href="/account#social-login" prefetch={false}>내 계정으로 돌아가기</AccountLink>}
      </>}>
      {!failure && <AuthNotice status="인증 결과를 확인하고 있어요." />}
    </AuthScreen>
  );
}
