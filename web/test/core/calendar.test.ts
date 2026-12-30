import { expect, test } from "vitest";
import {
  cardAgenda,
  CalendarAuthError,
  fetchCalendars,
  fetchTodayEvents,
  formatEventTime,
  formatSoonBadge,
  parseAuthHash,
  parseCalendarEvent,
  pollAuthPair,
  soonMinutes,
  todayAgenda,
  todayIsoBounds,
} from "../../src/core/calendar";
import type { CalendarEvent } from "../../src/core/calendar";
import { at } from "../support";

test("todayIsoBoundsCoversLocalDay", () => {
  const now = at(2026, 12, 29, 13, 30);
  const { timeMin, timeMax } = todayIsoBounds(now);
  const minDate = new Date(timeMin);
  const maxDate = new Date(timeMax);
  expect(minDate.getFullYear()).toBe(2026);
  expect(minDate.getMonth()).toBe(11);
  expect(minDate.getDate()).toBe(29);
  expect(minDate.getHours()).toBe(0);
  expect(minDate.getMinutes()).toBe(0);
  expect(maxDate.getHours()).toBe(23);
  expect(maxDate.getMinutes()).toBe(59);
});

test("parseCalendarEventHandlesTimedAndAllDay", () => {
  const timed = parseCalendarEvent({
    id: "e1",
    calendarId: "c1",
    title: "피아노 학원",
    start: "2026-12-29T15:00:00+09:00",
    end: "2026-12-29T16:00:00+09:00",
    allDay: false,
  });
  expect(timed?.title).toBe("피아노 학원");
  expect(timed?.allDay).toBe(false);
  expect(timed?.startMs).toBe(Date.parse("2026-12-29T15:00:00+09:00"));

  const allDay = parseCalendarEvent({
    id: "e2",
    calendarId: "c1",
    title: "  ",
    start: "2026-12-29",
    end: "2026-12-30",
    allDay: true,
  });
  expect(allDay?.title).toBe("(제목 없음)");
  expect(allDay?.allDay).toBe(true);
});

function ev(id: string, over: Partial<CalendarEvent>): CalendarEvent {
  return { id, calendarId: "c1", title: id, startMs: 0, endMs: null, allDay: false, ...over };
}
const ms = (day: number, hour: number, minute = 0) => at(2026, 12, day, hour, minute).getTime();

test("todayAgendaListsWholeDayWithStatus", () => {
  const events: CalendarEvent[] = [
    ev("later", { startMs: ms(29, 17), endMs: ms(29, 18) }),
    ev("ongoing", { calendarId: "c2", startMs: ms(29, 13), endMs: ms(29, 14) }),
    ev("past", { startMs: ms(29, 10), endMs: ms(29, 11) }),
    ev("allday", { startMs: ms(29, 0), endMs: ms(30, 0), allDay: true }),
    ev("other", { calendarId: "c3", startMs: ms(29, 14) }),
    ev("tomorrow", { startMs: ms(30, 9) }),
  ];
  const agenda = todayAgenda(events, ["c1", "c2"], at(2026, 12, 29, 13, 30));
  expect(agenda.map((a) => [a.event.id, a.status])).toEqual([
    ["allday", "allDay"],
    ["past", "past"],
    ["ongoing", "ongoing"],
    ["later", "upcoming"],
  ]);
  expect(todayAgenda(events, [], at(2026, 12, 29, 13, 30))).toEqual([]);
});

test("todayAgendaIncludesEventsSpanningToday", () => {
  const events: CalendarEvent[] = [
    ev("trip", { startMs: ms(28, 0), endMs: ms(31, 0), allDay: true }),
    ev("endedYesterday", { startMs: ms(28, 0), endMs: ms(29, 0), allDay: true }),
    ev("overnight", { startMs: ms(28, 22), endMs: ms(29, 7) }),
  ];
  const agenda = todayAgenda(events, ["c1"], at(2026, 12, 29, 6, 0));
  expect(agenda.map((a) => [a.event.id, a.status])).toEqual([
    ["trip", "allDay"],
    ["overnight", "ongoing"],
  ]);
});

test("todayAgendaShowsSharedEventOnceAndTreatsMissingEndAsInstant", () => {
  const events: CalendarEvent[] = [
    ev("shared", { startMs: ms(29, 15) }),
    ev("shared", { calendarId: "c2", startMs: ms(29, 15) }),
  ];
  expect(todayAgenda(events, ["c1", "c2"], at(2026, 12, 29, 14, 59)).map((a) => a.status)).toEqual(["upcoming"]);
  expect(todayAgenda(events, ["c1", "c2"], at(2026, 12, 29, 15, 1)).map((a) => a.status)).toEqual(["past"]);
});

test("cardAgendaPicksTwoUnfinishedPreferringTimedEvents", () => {
  const events: CalendarEvent[] = [
    ev("allday", { startMs: ms(29, 0), endMs: ms(30, 0), allDay: true }),
    ev("past", { startMs: ms(29, 10), endMs: ms(29, 11) }),
    ev("piano", { startMs: ms(29, 15), endMs: ms(29, 16) }),
    ev("dentist", { startMs: ms(29, 17), endMs: ms(29, 18) }),
  ];
  const pick = (hour: number) => {
    const { items, more } = cardAgenda(todayAgenda(events, ["c1"], at(2026, 12, 29, hour, 30)));
    return [items.map((i) => i.event.id), more];
  };
  expect(pick(13)).toEqual([["piano", "dentist"], 1]);
  expect(pick(15)).toEqual([["piano", "dentist"], 1]);
  // 시각이 있는 일정이 하나만 남으면 종일 일정이 빈자리를 채우고 위에 옵니다.
  expect(pick(16)).toEqual([["allday", "dentist"], 0]);
  expect(pick(19)).toEqual([["allday"], 0]);
  expect(cardAgenda([])).toEqual({ items: [], more: 0 });
});

test("soonMinutesHighlightsWithin30MinutesExcludingAllDay", () => {
  const piano = ev("piano", { startMs: ms(29, 15, 0), endMs: ms(29, 16, 0) });
  const allday = ev("allday", { startMs: ms(29, 0), endMs: ms(30, 0), allDay: true });
  expect(soonMinutes({ event: piano, status: "upcoming" }, ms(29, 14, 30))).toBe(30);
  expect(soonMinutes({ event: piano, status: "upcoming" }, ms(29, 14, 45))).toBe(15);
  expect(soonMinutes({ event: piano, status: "upcoming" }, at(2026, 12, 29, 14, 59, 59).getTime())).toBe(1);
  expect(soonMinutes({ event: piano, status: "upcoming" }, ms(29, 14, 29))).toBeNull();
  expect(soonMinutes({ event: piano, status: "ongoing" }, ms(29, 15, 0))).toBeNull();
  expect(soonMinutes({ event: piano, status: "past" }, ms(29, 16, 5))).toBeNull();
  expect(soonMinutes({ event: allday, status: "allDay" }, ms(29, 14, 45))).toBeNull();
  expect(soonMinutes({ event: piano, status: "upcoming" }, ms(29, 14, 45), 0)).toBeNull();
  expect(soonMinutes({ event: piano, status: "upcoming" }, ms(29, 14, 15), 60)).toBe(45);
  expect(soonMinutes({ event: piano, status: "upcoming" }, ms(29, 13, 30), 120)).toBe(90);
  expect(formatSoonBadge(15)).toBe("15분 후");
  expect(formatSoonBadge(60)).toBe("1시간 후");
  expect(formatSoonBadge(80)).toBe("1시간 20분 후");
});

test("formatEventTimeFormatsKorean12Hour", () => {
  expect(formatEventTime(at(2026, 12, 29, 0, 5).getTime())).toBe("오전 12:05");
  expect(formatEventTime(at(2026, 12, 29, 9, 30).getTime())).toBe("오전 9:30");
  expect(formatEventTime(at(2026, 12, 29, 12, 0).getTime())).toBe("오후 12:00");
  expect(formatEventTime(at(2026, 12, 29, 15, 0).getTime())).toBe("오후 3:00");
});

test("parseAuthHashExtractsSessionAndEmail", () => {
  expect(parseAuthHash("#calendar_session=abc123&calendar_email=dad%40example.com")).toEqual({
    sessionToken: "abc123",
    accountEmail: "dad@example.com",
  });
  expect(parseAuthHash("#calendar_session=abc123")).toEqual({ sessionToken: "abc123", accountEmail: null });
  expect(parseAuthHash("#other=1")).toBeNull();
  expect(parseAuthHash("")).toBeNull();
});

test("apiHelpersThrowCalendarAuthErrorOn401", async () => {
  const unauthFetch = async () => new Response(JSON.stringify({ error: "reauth_required" }), { status: 401 });
  await expect(fetchCalendars("https://cal.example.workers.dev", "tok", undefined, unauthFetch)).rejects.toBeInstanceOf(
    CalendarAuthError,
  );
  await expect(
    fetchTodayEvents("https://cal.example.workers.dev", "tok", ["c1"], at(2026, 12, 29, 13, 0), undefined, unauthFetch),
  ).rejects.toBeInstanceOf(CalendarAuthError);
});

test("pollAuthPairParsesReadyAndPending", async () => {
  const pendingFetch = async () => new Response(JSON.stringify({ status: "pending" }), { status: 200 });
  expect(await pollAuthPair("https://cal.example.workers.dev", "pair1", undefined, pendingFetch)).toEqual({
    status: "pending",
  });

  const readyFetch = async () =>
    new Response(JSON.stringify({ status: "ready", sessionToken: "tok1", email: "mom@example.com" }), { status: 200 });
  expect(await pollAuthPair("https://cal.example.workers.dev", "pair1", undefined, readyFetch)).toEqual({
    status: "ready",
    sessionToken: "tok1",
    email: "mom@example.com",
  });
});
