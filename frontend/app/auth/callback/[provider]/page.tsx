import type { Metadata } from "next";
import { notFound } from "next/navigation";

import SocialCallback from "@/features/auth/components/social-callback";
import { isSocialProvider, socialProviders } from "@/features/auth/lib/social-auth";

export const metadata: Metadata = {
  title: "소셜 로그인 확인",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export const dynamicParams = false;

export function generateStaticParams() {
  return socialProviders.map((provider) => ({ provider }));
}

export default async function SocialCallbackPage({ params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!isSocialProvider(provider)) notFound();
  return <SocialCallback provider={provider} />;
}
