import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FilterListSource } from "../config/lists.js";

interface CacheMeta {
  etag?: string;
  lastModified?: string;
  fetchedAt: string;
}

export async function fetchFilterList(
  source: FilterListSource,
  cacheDir: string
): Promise<{ content: string; fromCache: boolean }> {
  await mkdir(cacheDir, { recursive: true });

  const filePath = path.join(cacheDir, `${source.id}.txt`);
  const metaPath = path.join(cacheDir, `${source.id}.meta.json`);

  let meta: CacheMeta | null = null;
  try {
    meta = JSON.parse(await readFile(metaPath, "utf-8")) as CacheMeta;
  } catch {
    meta = null;
  }

  const headers: Record<string, string> = {
    "User-Agent": "ProBlocker-Compiler/0.1 (+MV3)",
  };
  if (meta?.etag) headers["If-None-Match"] = meta.etag;
  if (meta?.lastModified) headers["If-Modified-Since"] = meta.lastModified;

  const response = await fetch(source.url, { headers });

  if (response.status === 304) {
    const cached = await readFile(filePath, "utf-8");
    return { content: cached, fromCache: true };
  }

  if (!response.ok) {
    throw new Error(
      `Falha ao baixar ${source.name} (${source.url}): HTTP ${response.status}`
    );
  }

  const content = await response.text();
  await writeFile(filePath, content, "utf-8");

  const nextMeta: CacheMeta = {
    etag: response.headers.get("etag") ?? undefined,
    lastModified: response.headers.get("last-modified") ?? undefined,
    fetchedAt: new Date().toISOString(),
  };
  await writeFile(metaPath, JSON.stringify(nextMeta, null, 2), "utf-8");

  return { content, fromCache: false };
}
