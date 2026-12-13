import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function showUsage() {
  const guide = readFileSync(new URL("../references/quickstart.md", import.meta.url), "utf8");
  console.log("\n" + guide.trim());
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  showUsage();
}
