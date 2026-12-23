import { api } from "@/lib/api";

export const socialProviders = ["google", "github", "microsoft"] as const;
export type SocialProvider = (typeof socialProviders)[number];

export const socialProviderLabels: Record<SocialProvider, string> = {
  google: "Google",
  github: "GitHub",
  microsoft: "Microsoft",
};

const providerHosts: Record<SocialProvider, string> = {
  google: "accounts.google.com",
  github: "github.com",
  microsoft: "login.microsoftonline.com",
};

export function isSocialProvider(value: string): value is SocialProvider {
  return socialProviders.some((provider) => value === provider);
}

export async function startSocialAuth(
  provider: SocialProvider,
  body: { action: "login" } | { action: "link"; password: string },
) {
  const response = await api<{ url: string }>(`/auth/social/${provider}/start`, {
    method: "POST",
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const url = new URL(response.url);
  if (url.origin !== `https://${providerHosts[provider]}` || url.username || url.password) {
    throw new Error("Unexpected sign-in destination");
  }
  window.location.assign(url.href);
}
