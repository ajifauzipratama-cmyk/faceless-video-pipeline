export function toActiveRunMediaPath(src: string): string {
  const cleaned = src.replace(/^\/+/, "");
  if (cleaned.startsWith("active-run/")) {
    return cleaned;
  }
  if (cleaned.startsWith("media/")) {
    return `active-run/${cleaned}`;
  }
  return `active-run/media/${cleaned}`;
}

export function isVideoMediaPath(src: string): boolean {
  return /\.(mp4|webm|mov)(\?.*)?$/i.test(src);
}
