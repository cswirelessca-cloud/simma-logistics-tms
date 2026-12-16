export function getStorageObjectPath(fileUrl: string | null | undefined): string | null {
  const path = fileUrl?.trim();
  if (!path || path.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(path)) return null;
  return path;
}
