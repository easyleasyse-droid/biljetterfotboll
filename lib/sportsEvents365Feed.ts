const API_USERNAME = process.env.SE365_USERNAME;
const API_PASSWORD = process.env.SE365_PASSWORD;
const API_KEY = process.env.SE365_API_KEY;
export const SE365_AFFILIATE_ID = '5jutr9xaq8h3j';

const BASE_URL = 'https://api-v2.sportsevents365.com';
const MAX_PAGES_PER_TOURNAMENT = 5;
const PAGE_TIMEOUT_MS = 4000;

const TOURNAMENT_IDS = [
  9,   // Premier League
  24,  // La Liga
  36,  // Serie A
  42,  // UEFA Champions League
  46,  // UEFA Europa League
  12,  // Bundesliga
  13,  // Ligue 1
  15   // Eredivisie
];

function buildSportsEvents365Url(targetUrl: string, homeTeam?: string): string {
  if (targetUrl && targetUrl.trim().length > 0) {
    const url = targetUrl.trim();
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}a_aid=${SE365_AFFILIATE_ID}`;
  }

  const cleanHome = encodeURIComponent(homeTeam || '');
  return `https://www.sportsevents365.com/?a_aid=${SE365_AFFILIATE_ID}${cleanHome ? `&q=${cleanHome}` : ''}`;
}

function parseSe365Date(dateStr: string): string {
  if (!dateStr) return '';
  if (dateStr.includes('/')) {
    const parts = dateStr.split('/');
    if (parts.length === 3) {
      const [day, month, year] = parts;
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }
  return dateStr.split('T')[0];
}

function cleanTeamName(name: string): string {
  if (!name) return '';
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

async function fetchTournamentPage(tournamentId: number, page: number, authHeader: string) {
  const url = `${BASE_URL}/events/tournament/${tournamentId}?apiKey=${API_KEY}&currency=EUR&page=${page}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': authHeader,
        'Accept': 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      console.error(`SE365 HTTP ${response.status} (tournament ${tournamentId}, page ${page}):`, errBody.slice(0, 200));
      return [];
    }

    const json = await response.json();
    const rawEvents = json.data || json.events || (Array.isArray(json) ? json : []);

    if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
      return [];
    }

    return rawEvents.map((event: any) => {
      const rawHome = event.homeTeam?.name || event.home_team || '';
      const rawAway = event.awayTeam?.name || event.away_team || '';

      const homeName = cleanTeamName(rawHome);
      const awayName = cleanTeamName(rawAway);

      const formattedDate = parseSe365Date(event.dateOfEvent || event.date || '');

      const rawPrice = event.minTicketPrice?.price ?? event.minPrice ?? 0;
      const currency = event.minTicketPrice?.currency || event.currency || 'EUR';
      const parsedPrice = typeof rawPrice === 'number' ? rawPrice : parseFloat(rawPrice) || 0;

      const rawUrl = event.eventUrl || event.url || '';

      return {
        id: `se365-${event.id}`,
        merchant: 'Sports Events 365',
        homeTeam: homeName,
        awayTeam: awayName,
        tournament: event.tournament?.name || '',
        venue: event.venue?.name || '',
        city: event.city?.name || '',
        date: formattedDate,
        minPrice: parsedPrice,
        currency,
        url: buildSportsEvents365Url(rawUrl, homeName),
      };
    });
  } catch (err: any) {
    clearTimeout(timeoutId);
    console.error(`SE365 fetch error (tournament ${tournamentId}, page ${page}):`, err?.message || err);
    return [];
  }
}

async function fetchTournamentPages(tournamentId: number, authHeader: string) {
  const matches: any[] = [];

  for (let page = 1; page <= MAX_PAGES_PER_TOURNAMENT; page++) {
    const pageMatches = await fetchTournamentPage(tournamentId, page, authHeader);
    if (!pageMatches.length) {
      break;
    }
    matches.push(...pageMatches);
  }

  return matches;
}

export async function fetchSportsEvents365Matches() {
  if (!API_USERNAME || !API_PASSWORD || !API_KEY) {
    console.error("SE365 saknar miljövariabler:", {
      hasUsername: Boolean(API_USERNAME),
      hasPassword: Boolean(API_PASSWORD),
      hasApiKey: Boolean(API_KEY),
    });
    return {
      success: false,
      count: 0,
      matches: [],
    };
  }

  const authHeader = 'Basic ' + Buffer.from(`${API_USERNAME}:${API_PASSWORD}`).toString('base64');
  const results = await Promise.all(
    TOURNAMENT_IDS.map((tournamentId) => fetchTournamentPages(tournamentId, authHeader))
  );

  const allMatches = results.flat();

  return {
    success: allMatches.length > 0,
    count: allMatches.length,
    matches: allMatches,
  };
}