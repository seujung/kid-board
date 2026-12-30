import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Clock } from "../../clock";
import { CALENDAR_REFRESH_MS, CalendarAuthError, fetchTodayEvents } from "../../core/calendar";
import type { CalendarEvent, CalendarFetcher } from "../../core/calendar";
import { dayDateOf, sameDay } from "../../core/dayDate";
import type { DayDate } from "../../core/dayDate";
import type { BoardStore } from "../../store/boardStore";

const MAX_PANELS = 2;

export interface CalendarState {
  events: CalendarEvent[];
  authExpired: boolean;
  refreshNow(): void;
}

/**
 * 표시 중인 자녀들이 선택한 구글 캘린더의 오늘 일정을 5분마다 가져옵니다.
 * 로그인 정보나 선택한 캘린더가 없으면 빈 목록을 유지하고 요청하지 않습니다.
 */
export function useCalendars(store: BoardStore, clock: Clock, fetcher?: CalendarFetcher): CalendarState {
  const [, setVersion] = useState(0);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [fetchedDay, setFetchedDay] = useState<DayDate | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => store.subscribe(() => setVersion((v) => v + 1)), [store]);

  const calendar = store.settings().calendar;
  const workerUrl = calendar?.workerUrl ?? "";
  const sessionToken = calendar?.sessionToken ?? "";
  const children = store.snapshot().children.slice(0, MAX_PANELS);
  const idSet = new Set<string>();
  for (const child of children) {
    for (const id of child.calendarIds) idSet.add(id);
  }
  const calendarIds = Array.from(idSet).sort();
  const idsKey = calendarIds.join(",");
  const now = clock.now();
  const today = dayDateOf(now);
  const dayKey = `${today.year}-${today.month}-${today.day}`;

  const fetchNow = useCallback(() => {
    controller.current?.abort();
    const cal = store.settings().calendar;
    if (!cal || !cal.workerUrl || !cal.sessionToken) {
      controller.current = null;
      setEvents([]);
      setAuthExpired(false);
      return;
    }
    const curChildren = store.snapshot().children.slice(0, MAX_PANELS);
    const curSet = new Set<string>();
    for (const c of curChildren) {
      for (const id of c.calendarIds) curSet.add(id);
    }
    const ids = Array.from(curSet).sort();
    if (ids.length === 0) {
      controller.current = null;
      setEvents([]);
      setAuthExpired(false);
      return;
    }

    const ctrl = new AbortController();
    controller.current = ctrl;
    const reqNow = clock.now();
    const reqDay = dayDateOf(reqNow);
    fetchTodayEvents(cal.workerUrl, cal.sessionToken, ids, reqNow, ctrl.signal, fetcher)
      .then((list) => {
        if (ctrl.signal.aborted) return;
        controller.current = null;
        setEvents(list);
        setFetchedDay(reqDay);
        setAuthExpired(false);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        controller.current = null;
        if (err instanceof CalendarAuthError) {
          setAuthExpired(true);
          setEvents([]);
        }
        // 네트워크 오류 등은 마지막으로 받은 일정을 그대로 둡니다.
      });
  }, [store, clock, fetcher]);

  useEffect(() => {
    if (!workerUrl || !sessionToken || !idsKey) {
      controller.current?.abort();
      controller.current = null;
      setEvents([]);
      setAuthExpired(false);
      return;
    }
    fetchNow();
    const timer = window.setInterval(fetchNow, CALENDAR_REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      controller.current?.abort();
      controller.current = null;
    };
  }, [workerUrl, sessionToken, idsKey, dayKey, fetchNow]);

  const visibleEvents = fetchedDay && sameDay(fetchedDay, today) ? events : [];
  return { events: visibleEvents, authExpired, refreshNow: fetchNow };
}
