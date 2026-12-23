// Never turn provider-supplied credentials or non-web schemes into clickable links.
export function scmUrl(value?: string | null): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && (url.protocol === "https:" || url.protocol === "http:")) {
      return url.href;
    }
  } catch {
    return;
  }
}
