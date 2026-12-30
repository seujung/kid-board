export interface CalendarAccount {
  workerUrl: string;
  sessionToken: string | null;
  accountEmail: string | null;
}

export interface CalendarSummary {
  id: string;
  summary: string;
  color: string | null;
  primary: boolean;
}

export interface RawCalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  start: string | null;
  end: string | null;
  allDay: boolean;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  startMs: number;
  endMs: number | null;
  allDay: boolean;
}

export class CalendarAuthError extends Error {
  constructor(message = "Google 로그인이 만료되었어요") {
    super(message);
    this.name = "CalendarAuthError";
  }
}

export const CALENDAR_REFRESH_MS = 5 * 60 * 1000;
/** 앱이 쓰는 캘린더 Worker 주소입니다. 빌드할 때 `VITE_CALENDAR_WORKER_URL`로 바꿀 수 있습니다. */
export const DEFAULT_WORKER_URL: string =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_CALENDAR_WORKER_URL ||
  "https://kid-board-calendar.kid-board.workers.dev";

export type CalendarFetcher = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetcher: CalendarFetcher = (input, init) => fetch(input, init);

/** 현지 시각 기준 오늘 00:00:00.000 ~ 23:59:59.999 ISO 범위를 돌려줍니다. */
export function todayIsoBounds(now: Date): { timeMin: string; timeMax: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  return { timeMin: start.toISOString(), timeMax: end.toISOString() };
}

function parseDateTimeOrDate(value: string | null, allDay: boolean): number | null {
  if (!value) return null;
  if (allDay) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
    return isFinite(d.getTime()) ? d.getTime() : null;
  }
  const ms = Date.parse(value);
  return isFinite(ms) ? ms : null;
}

export function parseCalendarEvent(raw: RawCalendarEvent): CalendarEvent | null {
  const startMs = parseDateTimeOrDate(raw.start, raw.allDay);
  if (startMs === null) return null;
  const endMs = parseDateTimeOrDate(raw.end, raw.allDay);
  return {
    id: raw.id,
    calendarId: raw.calendarId,
    title: raw.title.trim() || "(제목 없음)",
    startMs,
    endMs,
    allDay: raw.allDay,
  };
}

export type AgendaStatus = "allDay" | "past" | "ongoing" | "upcoming";

export interface AgendaItem {
  event: CalendarEvent;
  status: AgendaStatus;
}

/**
 * 선택한 캘린더의 오늘 일정을 종일 일정, 시작 시각 순서로 돌려줍니다.
 * 어제 시작했거나 여러 날 이어지는 일정도 오늘과 겹치면 넣고, 여러 캘린더에 있는 같은 일정은 한 번만 넣습니다.
 */
export function todayAgenda(events: CalendarEvent[], calendarIds: string[], now: Date): AgendaItem[] {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const nowMs = now.getTime();
  const seen = new Set<string>();
  const items: AgendaItem[] = [];
  for (const e of events) {
    if (calendarIds.indexOf(e.calendarId) < 0) continue;
    const endMs = e.endMs ?? e.startMs;
    const startsToday = e.startMs >= dayStart && e.startMs < dayEnd;
    const continuesToday = e.startMs < dayStart && endMs > dayStart;
    if (!startsToday && !continuesToday) continue;
    const key = `${e.id}:${e.startMs}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const status: AgendaStatus = e.allDay
      ? "allDay"
      : nowMs < e.startMs
        ? "upcoming"
        : nowMs < endMs
          ? "ongoing"
          : "past";
    items.push({ event: e, status });
  }
  return items.sort((a, b) => {
    if (a.event.allDay !== b.event.allDay) return a.event.allDay ? -1 : 1;
    if (a.event.startMs !== b.event.startMs) return a.event.startMs - b.event.startMs;
    return a.event.title < b.event.title ? -1 : a.event.title > b.event.title ? 1 : 0;
  });
}

/** 카운트다운 카드에 넣는 일정의 최대 수입니다. */
export const CARD_AGENDA_MAX = 2;
/** 곧 다가오는 일정 강조 기본 시간(분)입니다. */
export const DEFAULT_AGENDA_SOON_MINUTES = 30;
/** 부모 설정에서 선택할 수 있는 곧 다가오는 일정 강조 시간(분) 목록입니다. 0은 끄기입니다. */
export const AGENDA_SOON_OPTIONS = [0, 10, 15, 30, 60, 120] as const;
/** 곧 다가오는 일정으로 강조할 시작 전 기준 시간(30분)입니다. */
export const SOON_THRESHOLD_MS = DEFAULT_AGENDA_SOON_MINUTES * 60 * 1000;

/**
 * 카운트다운 카드에 넣을 일정을 고릅니다. 끝난 일정은 빼고, 시각이 있는 가까운 일정을 먼저 고른 뒤
 * 남는 자리에 종일 일정을 넣습니다. `more`는 자리가 없어 빠진 일정 수입니다.
 */
export function cardAgenda(agenda: AgendaItem[]): { items: AgendaItem[]; more: number } {
  const open = agenda.filter((i) => i.status !== "past");
  const timed = open.filter((i) => i.status !== "allDay");
  const allDay = open.filter((i) => i.status === "allDay");
  const picked = timed.concat(allDay).slice(0, CARD_AGENDA_MAX);
  return { items: open.filter((i) => picked.indexOf(i) >= 0), more: open.length - picked.length };
}

/**
 * 시작 `thresholdMinutes`분 이내의 곧 다가오는 일정(종일 일정 제외)이면 남은 분을, 아니면 null을 돌려줍니다.
 */
export function soonMinutes(
  item: AgendaItem,
  nowMs: number,
  thresholdMinutes: number = DEFAULT_AGENDA_SOON_MINUTES,
): number | null {
  if (thresholdMinutes <= 0 || item.status !== "upcoming" || item.event.allDay) return null;
  const diff = item.event.startMs - nowMs;
  if (diff <= 0 || diff > thresholdMinutes * 60_000) return null;
  return Math.ceil(diff / 60_000);
}

/** 곧 다가오는 일정 배지 문구입니다. */
export function formatSoonBadge(minutes: number): string {
  if (minutes < 60) return `${minutes}분 후`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}시간 후` : `${h}시간 ${m}분 후`;
}

/** 시각을 "오전 9:30", "오후 3:00" 형식으로 바꿉니다. */
export function formatEventTime(startMs: number): string {
  const d = new Date(startMs);
  const hour24 = d.getHours();
  const minute = d.getMinutes();
  const period = hour24 < 12 ? "오전" : "오후";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const mm = minute < 10 ? `0${minute}` : String(minute);
  return `${period} ${hour12}:${mm}`;
}

/** OAuth 리디렉션 해시(`#calendar_session=...&calendar_email=...`)를 읽습니다. */
export function parseAuthHash(hash: string): { sessionToken: string; accountEmail: string | null } | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const sessionToken = params.get("calendar_session");
  if (!sessionToken) return null;
  const email = params.get("calendar_email");
  return { sessionToken, accountEmail: email && email.length > 0 ? email : null };
}

export async function fetchCalendars(
  workerUrl: string,
  sessionToken: string,
  signal?: AbortSignal,
  fetcher: CalendarFetcher = defaultFetcher,
): Promise<{ email: string | null; calendars: CalendarSummary[] }> {
  const res = await fetcher(`${workerUrl}/calendars`, {
    headers: { Authorization: `Bearer ${sessionToken}` },
    signal,
  });
  if (res.status === 401) throw new CalendarAuthError();
  if (!res.ok) throw new Error(`캘린더 목록을 불러오지 못했어요 (${res.status})`);
  const data = (await res.json()) as { email?: string | null; calendars?: CalendarSummary[] };
  return {
    email: typeof data.email === "string" ? data.email : null,
    calendars: Array.isArray(data.calendars) ? data.calendars : [],
  };
}

export async function fetchTodayEvents(
  workerUrl: string,
  sessionToken: string,
  calendarIds: string[],
  now: Date,
  signal?: AbortSignal,
  fetcher: CalendarFetcher = defaultFetcher,
): Promise<CalendarEvent[]> {
  if (calendarIds.length === 0) return [];
  const { timeMin, timeMax } = todayIsoBounds(now);
  const params = new URLSearchParams({
    calendarIds: calendarIds.join(","),
    timeMin,
    timeMax,
  });
  const res = await fetcher(`${workerUrl}/events?${params.toString()}`, {
    headers: { Authorization: `Bearer ${sessionToken}` },
    signal,
  });
  if (res.status === 401) throw new CalendarAuthError();
  if (!res.ok) throw new Error(`일정을 불러오지 못했어요 (${res.status})`);
  const data = (await res.json()) as { events?: RawCalendarEvent[] };
  const rawList = Array.isArray(data.events) ? data.events : [];
  const parsed: CalendarEvent[] = [];
  for (const item of rawList) {
    const e = parseCalendarEvent(item);
    if (e) parsed.push(e);
  }
  return parsed;
}

export type AuthPollResult =
  | { status: "pending" }
  | { status: "ready"; sessionToken: string; email: string | null };

export async function pollAuthPair(
  workerUrl: string,
  pairId: string,
  signal?: AbortSignal,
  fetcher: CalendarFetcher = defaultFetcher,
): Promise<AuthPollResult> {
  const params = new URLSearchParams({ pairId });
  const res = await fetcher(`${workerUrl}/auth/poll?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`로그인 확인에 실패했어요 (${res.status})`);
  const data = (await res.json()) as { status?: string; sessionToken?: string; email?: string | null };
  if (data.status === "ready" && typeof data.sessionToken === "string") {
    return { status: "ready", sessionToken: data.sessionToken, email: typeof data.email === "string" ? data.email : null };
  }
  return { status: "pending" };
}

export async function logoutCalendar(
  workerUrl: string,
  sessionToken: string,
  fetcher: CalendarFetcher = defaultFetcher,
): Promise<void> {
  await fetcher(`${workerUrl}/auth/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${sessionToken}` },
  }).catch(() => undefined);
}
