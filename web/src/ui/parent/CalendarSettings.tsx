import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  AGENDA_SOON_OPTIONS,
  CalendarAuthError,
  DEFAULT_WORKER_URL,
  fetchCalendars,
  logoutCalendar,
  pollAuthPair,
} from "../../core/calendar";
import type { CalendarSummary } from "../../core/calendar";
import type { BoardStore } from "../../store/boardStore";
import { Avatar } from "../avatar";
import { Confirm, ErrorLine, Notice, errorText, useNotice } from "./common";

export const CALENDAR_PAIR_STORAGE_KEY = "kid-board-cal-pair";
const AUTH_POLL_MS = 2000;

function randomHex24(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  bytes.forEach((b) => {
    out += (b < 16 ? "0" : "") + b.toString(16);
  });
  return out;
}

export interface CalendarSettingsProps {
  store: BoardStore;
  authExpired: boolean;
  refreshCalendars: () => void;
  onHold: (key: string, on: boolean) => void;
}

function soonOptionLabel(minutes: number): string {
  if (minutes === 0) return "끄기";
  if (minutes < 60) return `${minutes}분 전`;
  return `${minutes / 60}시간 전`;
}

/** 구글 캘린더 연동과 자녀별 노출할 캘린더(복수 선택)를 설정합니다. */
export function CalendarSettings({ store, authExpired, refreshCalendars, onHold }: CalendarSettingsProps) {
  const [, setVersion] = useState(0);
  useEffect(() => store.subscribe(() => setVersion((v) => v + 1)), [store]);

  const saved = store.settings().calendar;
  const soonMinutesSetting = store.settings().agendaSoonMinutes;
  const [calendars, setCalendars] = useState<CalendarSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [polling, setPolling] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, showNotice] = useNotice();
  const pollTimer = useRef(0);
  const listAbort = useRef<AbortController | null>(null);

  const workerUrl = saved?.workerUrl ?? "";
  const sessionToken = saved?.sessionToken ?? null;
  const accountEmail = saved?.accountEmail ?? null;
  const children = store.snapshot().children;

  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = 0;
    }
    setPolling(false);
    onHold("calendar-auth", false);
  }, [onHold]);

  useEffect(() => {
    return () => {
      if (pollTimer.current) window.clearInterval(pollTimer.current);
      onHold("calendar-auth", false);
      listAbort.current?.abort();
    };
  }, [onHold]);

  const loadList = useCallback(() => {
    const cal = store.settings().calendar;
    if (!cal || !cal.workerUrl || !cal.sessionToken) {
      setCalendars([]);
      return;
    }
    listAbort.current?.abort();
    const ctrl = new AbortController();
    listAbort.current = ctrl;
    setLoadingList(true);
    setError(null);
    fetchCalendars(cal.workerUrl, cal.sessionToken, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        listAbort.current = null;
        setLoadingList(false);
        setCalendars(res.calendars);
        if (res.email && res.email !== cal.accountEmail) {
          store
            .setCalendar({ workerUrl: cal.workerUrl, sessionToken: cal.sessionToken, accountEmail: res.email })
            .catch(() => undefined);
        }
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        listAbort.current = null;
        setLoadingList(false);
        if (err instanceof CalendarAuthError) {
          setCalendars([]);
          setError("Google 로그인이 만료되었어요. 다시 로그인해 주세요.");
          return;
        }
        setError(errorText(err));
      });
  }, [store]);

  useEffect(() => {
    if (workerUrl && sessionToken) loadList();
    else setCalendars([]);
  }, [workerUrl, sessionToken, loadList]);

  const startLogin = async () => {
    setError(null);
    const keepSession = saved && saved.workerUrl === DEFAULT_WORKER_URL;
    try {
      await store.setCalendar({
        workerUrl: DEFAULT_WORKER_URL,
        sessionToken: keepSession ? saved.sessionToken : null,
        accountEmail: keepSession ? saved.accountEmail : null,
      });
    } catch (err) {
      setError(errorText(err));
      return;
    }

    const pairId = randomHex24();
    try {
      window.sessionStorage.setItem(CALENDAR_PAIR_STORAGE_KEY, JSON.stringify({ workerUrl: DEFAULT_WORKER_URL, pairId }));
    } catch {
      // sessionStorage가 막힌 환경에서도 새 창 폴링은 계속 진행합니다.
    }

    const returnUrl = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    const startUrl = `${DEFAULT_WORKER_URL}/auth/start?pairId=${encodeURIComponent(pairId)}&returnUrl=${encodeURIComponent(returnUrl)}`;
    const popup = window.open(startUrl, "_blank");
    if (!popup) {
      window.location.href = startUrl;
      return;
    }

    stopPolling();
    setPolling(true);
    onHold("calendar-auth", true);

    const check = () => {
      pollAuthPair(DEFAULT_WORKER_URL, pairId)
        .then((res) => {
          if (res.status !== "ready") return;
          stopPolling();
          store
            .setCalendar({ workerUrl: DEFAULT_WORKER_URL, sessionToken: res.sessionToken, accountEmail: res.email })
            .then(() => {
              refreshCalendars();
            })
            .catch((err: unknown) => setError(errorText(err)));
        })
        .catch(() => {
          // 일시적인 네트워크 오류는 다음 주기에 다시 확인합니다.
        });
    };
    check();
    pollTimer.current = window.setInterval(check, AUTH_POLL_MS);
  };

  const doLogout = () => {
    setConfirmLogout(false);
    if (workerUrl && sessionToken) {
      logoutCalendar(workerUrl, sessionToken);
    }
    store
      .setCalendar(workerUrl ? { workerUrl, sessionToken: null, accountEmail: null } : null)
      .then(
        () => {
          setCalendars([]);
          refreshCalendars();
        },
        (err: unknown) => setError(errorText(err)),
      );
  };

  const toggleCalendarForChild = (childID: string, currentIds: string[], calendarId: string) => {
    const exists = currentIds.indexOf(calendarId) >= 0;
    const nextIds = exists ? currentIds.filter((id) => id !== calendarId) : currentIds.concat([calendarId]);
    store.setChildCalendars(childID, nextIds).then(
      () => refreshCalendars(),
      (err: unknown) => setError(errorText(err)),
    );
  };

  return (
    <div class="p-section">
      <ErrorLine text={error} />

      <div class="p-group">
        <div class="p-group-title">Google 계정</div>
        {!sessionToken ? (
          <div class="p-list">
            <div class="p-row cal-account-row">
              <div class="cal-account-info">
                <div class="p-row-title">{polling ? "브라우저에서 로그인 진행 중…" : "연결된 계정이 없어요"}</div>
                <div class="p-hint">
                  {polling
                    ? "Google 로그인을 마치면 그 창을 닫고 돌아와 주세요. 연결까지 1분쯤 걸릴 수 있어요."
                    : "로그인 후 자녀별로 표시할 캘린더를 여러 개 고를 수 있어요."}
                </div>
              </div>
              {polling ? (
                <button type="button" class="p-button" onClick={stopPolling}>
                  취소
                </button>
              ) : (
                <button type="button" class="p-button primary" onClick={startLogin}>
                  Google 로그인
                </button>
              )}
            </div>
          </div>
        ) : (
          <div class="p-list">
            <div class="p-row cal-account-row">
              <div class="cal-account-info">
                <div class="p-row-title">{accountEmail || "Google 계정 연결됨"}</div>
                {authExpired && <div class="p-error-text">로그인이 만료되었어요. 다시 로그인해 주세요.</div>}
              </div>
              <div class="cal-account-actions">
                {authExpired && (
                  <button type="button" class="p-small-button" disabled={polling} onClick={startLogin}>
                    {polling ? "로그인 진행 중…" : "다시 로그인"}
                  </button>
                )}
                <button type="button" class="p-small-button" disabled={loadingList} onClick={loadList}>
                  {loadingList ? "불러오는 중…" : "목록 새로고침"}
                </button>
                <button type="button" class="p-small-button danger" onClick={() => setConfirmLogout(true)}>
                  로그아웃
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div class="p-group">
        <div class="p-group-title">곧 다가오는 일정 강조</div>
        <div class="p-list">
          <div class="p-row cal-soon-row">
            <span class="p-row-title">강조 시작 시간</span>
            <div class="p-segment" role="radiogroup" aria-label="일정 강조 시작 시간">
              {AGENDA_SOON_OPTIONS.map((m) => (
                <button
                  type="button"
                  key={m}
                  role="radio"
                  aria-checked={soonMinutesSetting === m}
                  class={soonMinutesSetting === m ? "p-segment-item on" : "p-segment-item"}
                  onClick={() => {
                    if (soonMinutesSetting === m) return;
                    setError(null);
                    store
                      .setAgendaSoonMinutes(m)
                      .then(
                        () => showNotice("저장했어요"),
                        (err: unknown) => setError(errorText(err)),
                      );
                  }}
                >
                  {soonOptionLabel(m)}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div class="p-footnote">시작 전 설정한 시간 안에 들어온 일정을 노란색으로 강조해 보여 줘요.</div>
      </div>

      {sessionToken && (
        <div class="p-group">
          <div class="p-group-title">자녀별 표시할 캘린더 (복수 선택)</div>
          {loadingList && calendars.length === 0 ? (
            <div class="p-status">캘린더 목록을 불러오는 중…</div>
          ) : calendars.length === 0 ? (
            <div class="p-empty">불러온 캘린더가 없어요</div>
          ) : children.length === 0 ? (
            <div class="p-empty">먼저 자녀를 추가해 주세요</div>
          ) : (
            children.map((child) => (
              <div class="p-group cal-child-group" key={child.id}>
                <div class="p-group-title">
                  <Avatar value={child.avatar} alt="" className="inline" /> {child.name}
                </div>
                <div class="p-list">
                  {calendars.map((cal) => {
                    const checked = child.calendarIds.indexOf(cal.id) >= 0;
                    return (
                      <button
                        type="button"
                        key={cal.id}
                        class="p-row cal-item"
                        aria-pressed={checked}
                        onClick={() => toggleCalendarForChild(child.id, child.calendarIds, cal.id)}
                      >
                        <span class="cal-check" aria-hidden="true">
                          {checked ? "☑" : "☐"}
                        </span>
                        <span
                          class="cal-dot"
                          style={{ background: cal.color || "#2f6fb3" }}
                          aria-hidden="true"
                        />
                        <span class="p-row-title">{cal.summary}</span>
                        {cal.primary && <span class="p-row-sub">기본</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
          <div class="p-footnote">
            선택한 캘린더의 남은 오늘 일정이 보드의 카운트다운 칸에 최대 2개까지 표시돼요.
          </div>
        </div>
      )}

      {confirmLogout && (
        <Confirm
          title="Google 계정 연결을 끊을까요?"
          body="보드에 표시되던 구글 캘린더 일정이 더 이상 보이지 않아요."
          confirmLabel="로그아웃"
          danger
          onCancel={() => setConfirmLogout(false)}
          onConfirm={doLogout}
        />
      )}
      <Notice text={notice} />
    </div>
  );
}
