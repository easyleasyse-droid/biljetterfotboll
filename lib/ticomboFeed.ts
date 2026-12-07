export interface TicomboTicket {
  title: string;
  price: number;
  currency: string;
  directUrl: string;
}

const FEED_TIMEOUT_MS = 8000;

const TEAM_SYNONYMS: Record<string, string> = {
  psg: "paris saint germain",
  "paris sg": "paris saint germain",
  "bayern munchen": "bayern munich",
  bayern: "bayern munich",
  "inter milan": "inter",
  internazionale: "inter",
  "ath bilbao": "athletic bilbao",
  "atletico de madrid": "atletico madrid",
  "atletico madrid": "atletico madrid",
  "bodo glimt": "bodo glimt",
  "bodo/glimt": "bodo glimt",
  "fk bodo glimt": "bodo glimt",
};

function cleanTeamName(name: string): string {
  if (!name) return "";

  let cleaned = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/å/g, "a")
    .replace(/\b(fc|cf|afc|sc|club|cd|as|ac|ss|rc|sd|ud|us|cfc|calcio|rcd|de)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (TEAM_SYNONYMS[cleaned]) {
    cleaned = TEAM_SYNONYMS[cleaned];
  } else {
    for (const [alias, canonical] of Object.entries(TEAM_SYNONYMS)) {
      const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      cleaned = cleaned.replace(new RegExp(`\\b${escapedAlias}\\b`, "g"), canonical);
    }
  }

  return cleaned.replace(/\s+/g, " ").trim();
}

function parseCsvLineStrict(text: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      result.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
  }
  result.push(cur.trim());
  return result;
}

function parseDateToIso(dateStr: string): string {
  if (!dateStr) return "";
  const clean = dateStr.trim().split(" ")[0].split("T")[0];
  if (clean.includes("/")) {
    const parts = clean.split("/");
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        return `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
      }
      return `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`;
    }
  }
  return clean;
}

export async function fetchTicomboParsedRows(): Promise<any[]> {
  const feedUrl =
    process.env.TICOMBO_FEED_URL ||
    "https://feeds.performancehorizon.com/biljetterfotboll/1011l6399/a1f3f49c2e6d13ca6d33d24088acc238";

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);

  try {
    const response = await fetch(feedUrl, {
      cache: "no-store",
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) return [];

    const rawCsv = await response.text();
    const lines = rawCsv.split(/\r?\n/);
    if (lines.length < 2) return [];

    const headers = parseCsvLineStrict(lines[0]).map((h) => h.toLowerCase().trim());

    const nameIdx = headers.indexOf("event_name");
    const fullNameIdx = headers.indexOf("event_full_name");
    const categoryIdx = headers.indexOf("category");
    const linkIdx = headers.indexOf("deep_link");
    const priceIdx =
      headers.indexOf("min_final_sell_price") !== -1
        ? headers.indexOf("min_final_sell_price")
        : headers.indexOf("min_sell_price");
    const currencyIdx = headers.indexOf("currency");
    const dateIdx = headers.indexOf("event_start_date");

    const rows: any[] = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || line.trim().length === 0) continue;

      const cols = parseCsvLineStrict(line);

      const category =
        categoryIdx !== -1 && categoryIdx < cols.length
          ? cols[categoryIdx].toLowerCase()
          : "";
      if (category && (category.includes("music") || category.includes("concert"))) {
        continue;
      }

      const eventName = nameIdx !== -1 && nameIdx < cols.length ? cols[nameIdx] : "";
      const eventFullName =
        fullNameIdx !== -1 && fullNameIdx < cols.length ? cols[fullNameIdx] : "";
      const rawUrl = linkIdx !== -1 && linkIdx < cols.length ? cols[linkIdx] : "";
      const priceRaw = priceIdx !== -1 && priceIdx < cols.length ? cols[priceIdx] : "";

      if (!rawUrl || !priceRaw) continue;

      const fullTitleStr = `${eventName} ${eventFullName}`.trim();

      rows.push({
        title: fullTitleStr,
        cleanTitle: cleanTeamName(fullTitleStr),
        date: dateIdx !== -1 && dateIdx < cols.length ? cols[dateIdx] : "",
        price: parseFloat(priceRaw),
        currency:
          currencyIdx !== -1 && currencyIdx < cols.length && cols[currencyIdx]
            ? cols[currencyIdx]
            : "EUR",
        url: rawUrl.replace(/^"|"$/g, ""),
      });
    }

    return rows;
  } catch (error) {
    clearTimeout(timeoutId);
    console.error("Fel vid laddning av Ticombo:", error);
    return [];
  }
}

export function findTicomboTicketInRows(
  rows: any[],
  homeTeam: string,
  awayTeam: string,
  matchDate?: string
): TicomboTicket | null {
  if (!rows || rows.length === 0) return null;

  const cleanHome = cleanTeamName(homeTeam);
  const cleanAway = cleanTeamName(awayTeam);
  if (!cleanHome || !cleanAway || cleanHome === cleanAway) return null;

  const targetIso = matchDate ? parseDateToIso(matchDate) : "";

  const matches = rows.filter((row) => {
    const title = row.cleanTitle;
    if (!title) return false;

    // Undvik att "paris" matchar en titel som bara innehåller "paris saint germain"
    const titleWithoutHome = title.replace(cleanHome, " ").replace(/\s+/g, " ").trim();
    const hasHome = title.includes(cleanHome);
    const hasAway =
      cleanAway === "paris"
        ? /\bparis\b/.test(titleWithoutHome)
        : titleWithoutHome.includes(cleanAway);

    if (!hasHome || !hasAway) {
      return false;
    }

    if (targetIso) {
      if (!row.date) return false;
      const rowIso = parseDateToIso(row.date);
      if (!rowIso) return false;

      const tTime = new Date(targetIso).getTime();
      const rTime = new Date(rowIso).getTime();
      if (isNaN(tTime) || isNaN(rTime)) return false;

      const diffDays = Math.abs((tTime - rTime) / (1000 * 3600 * 24));
      if (diffDays > 1) return false;
    }

    return !isNaN(row.price) && row.price > 0 && row.url.startsWith("http");
  });

  if (matches.length === 0) return null;

  matches.sort((a, b) => a.price - b.price);
  const best = matches[0];

  return {
    title: `${homeTeam} vs ${awayTeam}`,
    price: best.price,
    currency: best.currency,
    directUrl: best.url,
  };
}