import fs from "node:fs";
import path from "node:path";

const STEAM_ID64 = process.env.STEAM_ID64 || "76561198208181141";
const PROFILE_URL = `https://steamcommunity.com/profiles/${STEAM_ID64}/?xml=1`;
const USER_AGENT =
  "Mozilla/5.0 (compatible; timercrack-profile-stats/1.0; +https://github.com/timercrack/timercrack)";

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripTags(str) {
  return decodeHtmlEntities(
    str
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function extractTag(xml, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const match = re.exec(xml);
  if (!match) return "";
  let val = match[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(val);
  if (cdata) {
    val = cdata[1];
  }
  return stripTags(val);
}

function extractGames(xml, limit = 4) {
  const games = [];
  const blockRe = /<mostPlayedGame>([\s\S]*?)<\/mostPlayedGame>/gi;
  let match;
  while ((match = blockRe.exec(xml)) !== null && games.length < limit) {
    const block = match[1];
    const name = extractTag(block, "gameName");
    if (!name) continue;
    games.push({
      name,
      iconUrl: extractTag(block, "gameIcon"),
      hoursPlayed: extractTag(block, "hoursPlayed"),
      hoursOnRecord: extractTag(block, "hoursOnRecord"),
    });
  }
  return games;
}

function visualWidth(str) {
  let w = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0) ?? 0;
    w += cp > 0x2e7f ? 2 : 1;
  }
  return w;
}

function truncateVisual(str, maxCols) {
  if (visualWidth(str) <= maxCols) return str;
  let out = "";
  let w = 0;
  for (const ch of str) {
    const cp = ch.codePointAt(0) ?? 0;
    const cw = cp > 0x2e7f ? 2 : 1;
    if (w + cw > maxCols - 1) break;
    out += ch;
    w += cw;
  }
  return `${out.trimEnd()}…`;
}

async function fetchImageDataUri(url) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const contentType =
      res.headers.get("content-type")?.split(";")[0]?.trim() || "image/jpeg";
    if (!contentType.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return null;
    return `data:${contentType};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

function formatMeta(memberSince, location) {
  const parts = [];
  const yearMatch = /\b(19|20)\d{2}\b/.exec(memberSince);
  if (yearMatch) {
    parts.push(`Since ${yearMatch[0]}`);
  } else if (memberSince) {
    parts.push(memberSince);
  }
  if (location) {
    parts.push(location.replace(/^Peking,\s*/i, ""));
  }
  return parts.join(" · ");
}

function formatHours(game) {
  const parts = [];
  if (game.hoursOnRecord) {
    parts.push(`总 ${game.hoursOnRecord}h`);
  }
  if (game.hoursPlayed && Number.parseFloat(game.hoursPlayed) > 0) {
    parts.push(`近2周 ${game.hoursPlayed}h`);
  }
  return parts.join(" · ") || "Recently played";
}

async function main() {
  const res = await fetch(PROFILE_URL, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    throw new Error(`Steam XML request failed with HTTP ${res.status}`);
  }
  const xml = await res.text();
  const steamId = extractTag(xml, "steamID");
  if (!steamId) {
    throw new Error("Could not parse <steamID> from Steam profile XML");
  }

  const memberSince = extractTag(xml, "memberSince");
  const location = extractTag(xml, "location");
  const summary = extractTag(xml, "summary");
  const avatarUrl =
    extractTag(xml, "avatarFull") || extractTag(xml, "avatarMedium");
  const games = extractGames(xml, 4);

  const [avatarDataUri, ...gameIconUris] = await Promise.all([
    fetchImageDataUri(avatarUrl),
    ...games.map((g) => fetchImageDataUri(g.iconUrl)),
  ]);

  const hasGames = games.length > 0;
  const height = hasGames ? 210 : 112;
  const metaText = truncateVisual(formatMeta(memberSince, location), 42);
  const summaryText = truncateVisual(
    summary || "Steam Profile",
    48,
  );
  const titleText = truncateVisual(steamId, 24);

  const clipDefs = [
    `<clipPath id="avatar-clip"><rect x="20" y="20" width="60" height="60" rx="8"/></clipPath>`,
    ...games.map((_, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 20 + col * 236 + 7;
      const y = 122 + row * 42 + 5;
      return `<clipPath id="game-clip-${idx}"><rect x="${x}" y="${y}" width="26" height="26" rx="5"/></clipPath>`;
    }),
  ].join("\n    ");

  const avatarEl = avatarDataUri
    ? `<image x="20" y="20" width="60" height="60" href="${avatarDataUri}" clip-path="url(#avatar-clip)" preserveAspectRatio="xMidYMid slice"/>`
    : `<rect x="20" y="20" width="60" height="60" rx="8" fill="#1f2e3d"/>`;

  const gameCards = games
    .map((game, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cardX = 20 + col * 236;
      const cardY = 122 + row * 42;
      const iconX = cardX + 7;
      const iconY = cardY + 5;
      const textX = cardX + 41;
      const iconUri = gameIconUris[idx];
      const iconEl = iconUri
        ? `<image x="${iconX}" y="${iconY}" width="26" height="26" href="${iconUri}" clip-path="url(#game-clip-${idx})" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect x="${iconX}" y="${iconY}" width="26" height="26" rx="5" fill="#2b3f52"/>`;
      const gameTitle = escapeXml(truncateVisual(game.name, 22));
      const gameHours = escapeXml(truncateVisual(formatHours(game), 26));
      return [
        `  <g>`,
        `    <rect x="${cardX}" y="${cardY}" width="224" height="36" rx="6" fill="#1f2e3d" stroke="#34495e" stroke-width="1"/>`,
        `    ${iconEl}`,
        `    <text x="${textX}" y="${cardY + 15}" class="game-name">${gameTitle}</text>`,
        `    <text x="${textX}" y="${cardY + 29}" class="game-hours">${gameHours}</text>`,
        `  </g>`,
      ].join("\n");
    })
    .join("\n");

  const gamesSection = hasGames
    ? [
        `  <line x1="20" y1="94" x2="480" y2="94" stroke="#3b5064" stroke-width="1"/>`,
        `  <text x="20" y="112" class="section">最近常玩</text>`,
        gameCards,
      ].join("\n")
    : "";

  const svg = `<svg width="500" height="${height}" viewBox="0 0 500 ${height}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="steam-title steam-desc">
  <title id="steam-title">${escapeXml(steamId)} · Steam Profile</title>
  <desc id="steam-desc">${escapeXml(summaryText)}</desc>
  <defs>
    ${clipDefs}
  </defs>
  <style>
    .title { font: 700 18px 'Segoe UI', Ubuntu, 'Microsoft YaHei', Sans-Serif; fill: #41b883; }
    .badge-text { font: 600 11px 'Segoe UI', Ubuntu, Sans-Serif; fill: #41b883; }
    .meta { font: 500 11.5px 'Segoe UI', Ubuntu, Sans-Serif; fill: #9fb1c1; }
    .summary { font: 500 12.5px 'Segoe UI', Ubuntu, 'Microsoft YaHei', Sans-Serif; fill: #fffefe; }
    .section { font: 600 12px 'Segoe UI', Ubuntu, 'Microsoft YaHei', Sans-Serif; fill: #41b883; }
    .game-name { font: 600 11.5px 'Segoe UI', Ubuntu, 'Microsoft YaHei', Sans-Serif; fill: #fffefe; }
    .game-hours { font: 400 10px 'Segoe UI', Ubuntu, 'Microsoft YaHei', Sans-Serif; fill: #9fb1c1; }
  </style>
  <rect x="0.5" y="0.5" width="499" height="${height - 1}" rx="4.5" fill="#273849" stroke="#e4e2e2"/>
  ${avatarEl}
  <rect x="20" y="20" width="60" height="60" rx="8" fill="none" stroke="#41b883" stroke-width="1.5"/>
  <text x="94" y="38" class="title">${escapeXml(titleText)}</text>
  <rect x="424" y="21" width="56" height="20" rx="10" fill="#1f2e3d" stroke="#41b883" stroke-width="1"/>
  <text x="452" y="34.5" text-anchor="middle" class="badge-text">STEAM</text>
  <text x="94" y="57" class="meta">${escapeXml(metaText)}</text>
  <text x="94" y="76" class="summary">${escapeXml(summaryText)}</text>
${gamesSection}
</svg>
`;

  const trimmed = svg.trim();
  if (!trimmed.startsWith("<svg") || !trimmed.endsWith("</svg>")) {
    throw new Error("Generated Steam SVG failed structure validation");
  }

  fs.mkdirSync("assets", { recursive: true });
  fs.writeFileSync(path.join("assets", "steam.svg"), `${trimmed}\n`, "utf8");
  console.log(
    `[generate-steam-card] Generated assets/steam.svg (${trimmed.length} bytes, ${games.length} games)`,
  );
}

main().catch((err) => {
  console.error("[generate-steam-card] Failed:", err);
  process.exit(1);
});
