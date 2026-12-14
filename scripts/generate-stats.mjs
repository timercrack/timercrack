import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const grsDir = process.env.GRS_DIR || "/tmp/github-readme-stats";

const [{ default: statsCard }, { default: topLangsCard }] = await Promise.all([
  import(pathToFileURL(path.join(grsDir, "api", "index.js")).href),
  import(pathToFileURL(path.join(grsDir, "api", "top-langs.js")).href),
]);

async function renderCard(handler, query, label) {
  let output = "";
  const req = { query };
  const res = {
    setHeader() {},
    send(body) {
      output = typeof body === "string" ? body : String(body ?? "");
      return output;
    },
  };

  await handler(req, res);

  const trimmed = output.trim();
  const invalidReasons = [];
  if (!trimmed) {
    invalidReasons.push("empty output");
  }
  if (!trimmed.startsWith("<svg") || !trimmed.endsWith("</svg>")) {
    invalidReasons.push("output is not a valid <svg>...</svg> document");
  }
  for (const forbidden of [
    "Something went wrong",
    "Downtime due to GitHub API rate limiting",
    "not whitelisted",
  ]) {
    if (trimmed.includes(forbidden)) {
      invalidReasons.push(`contains error marker: ${forbidden}`);
    }
  }

  if (invalidReasons.length > 0) {
    console.error(
      `[generate-stats] Failed to generate ${label}: ${invalidReasons.join("; ")}`,
    );
    console.error(trimmed.slice(0, 1000));
    process.exit(1);
  }

  return `${trimmed}\n`;
}

const [topLangsSvg, statsSvg] = await Promise.all([
  renderCard(
    topLangsCard,
    {
      username: "timercrack",
      theme: "vue-dark",
      layout: "compact",
      langs_count: "10",
      hide: "shell,cmake,c,html",
      exclude_repo: "dashboard",
      size_weight: "0.7",
      count_weight: "0.3",
      locale: "cn",
      card_width: "500",
    },
    "assets/top-langs.svg",
  ),
  renderCard(
    statsCard,
    {
      username: "timercrack",
      show_icons: "true",
      theme: "vue-dark",
      locale: "cn",
      hide: "contribs",
      card_width: "500",
    },
    "assets/stats.svg",
  ),
]);

fs.mkdirSync("assets", { recursive: true });
fs.writeFileSync(path.join("assets", "top-langs.svg"), topLangsSvg, "utf8");
fs.writeFileSync(path.join("assets", "stats.svg"), statsSvg, "utf8");

console.log(
  `[generate-stats] Generated assets/top-langs.svg (${topLangsSvg.length} bytes) and assets/stats.svg (${statsSvg.length} bytes)`,
);
