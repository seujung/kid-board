import type { Clock } from "../../clock";
import type { BoardPhase } from "../../core/boardState";
import { DEFAULT_AGENDA_SOON_MINUTES, cardAgenda, formatEventTime, formatSoonBadge, soonMinutes } from "../../core/calendar";
import type { AgendaItem } from "../../core/calendar";
import { countdownLabel, finishedText, formatCountdown, remainingText } from "../../core/copy";
import { SECOND_MS, useBoundaryTick } from "./ticks";

/** 매초 다시 그리는 남은 시간 글자입니다. */
function CountdownText({ clock, deadline }: { clock: Clock; deadline: Date }) {
  useBoundaryTick(clock, SECOND_MS);
  return <span class="countdown-time">{formatCountdown(deadline.getTime() - clock.now().getTime())}</span>;
}

export interface CountdownCardProps {
  clock: Clock;
  phase: BoardPhase;
  remaining: number;
  progress: number;
  /** 오늘 일정입니다. 끝나지 않은 일정을 최대 2개 보여 줍니다. */
  agenda: AgendaItem[];
  /** 곧 다가오는 일정 강조 시작 시간(분)입니다. 0이면 끕니다. */
  agendaSoonMinutes?: number;
  /** 캘린더 로그인이 만료되었는지입니다. */
  calendarExpired: boolean;
}

/** "등교까지 37분 55초" 카운트다운, 진행 막대, 남은 할 일 문구입니다. 일정이 있으면 막대와 문구 대신 일정을 보여 줍니다. */
export function CountdownCard({
  clock,
  phase,
  remaining,
  progress,
  agenda,
  agendaSoonMinutes = DEFAULT_AGENDA_SOON_MINUTES,
  calendarExpired,
}: CountdownCardProps) {
  const { items, more } = cardAgenda(agenda);
  if (items.length > 0) {
    const nowMs = clock.now().getTime();
    const firstTimed = items.findIndex((i) => !i.event.allDay);
    const primaryIdx = firstTimed >= 0 ? firstTimed : 0;
    return (
      <div class="countdown-card with-agenda">
        <div class="countdown-row">
          {phase.kind === "finished" ? (
            <span class="countdown-label">{finishedText(phase.allDone)}</span>
          ) : (
            <>
              <span class="countdown-label">{countdownLabel(phase)}</span>
              <CountdownText clock={clock} deadline={phase.deadline} />
            </>
          )}
          {more > 0 && <span class="agenda-more">일정 {more}개 더</span>}
        </div>
        {items.map(({ event, status }, idx) => {
          const soon = soonMinutes({ event, status }, nowMs, agendaSoonMinutes);
          const itemClass =
            soon !== null ? "agenda-item soon" : idx === primaryIdx ? "agenda-item primary" : "agenda-item secondary";
          return (
            <div key={`${event.id}:${event.startMs}`} class={itemClass}>
              {soon !== null && (
                <span class="agenda-soon-icon" aria-hidden="true">
                  ⏰
                </span>
              )}
              <span class="agenda-time">{event.allDay ? "종일" : formatEventTime(event.startMs)}</span>
              <span class="agenda-title">{event.title}</span>
              {status === "ongoing" && <span class="agenda-now">지금</span>}
              {soon !== null && <span class="agenda-soon">{formatSoonBadge(soon)}</span>}
            </div>
          );
        })}
      </div>
    );
  }
  if (phase.kind === "finished") {
    return (
      <div class="countdown-card finished">
        <span class="finished-icon">{phase.allDone ? "🌟" : "🌙"}</span>
        <span class="finished-text">{finishedText(phase.allDone)}</span>
      </div>
    );
  }
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return (
    <div class="countdown-card">
      <div class="countdown-row">
        <span class="countdown-label">{countdownLabel(phase)}</span>
        <CountdownText clock={clock} deadline={phase.deadline} />
      </div>
      <div class="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div class="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      {calendarExpired ? (
        <div class="countdown-remaining agenda-expired">📅 설정에서 캘린더에 다시 로그인해 주세요</div>
      ) : (
        <div class="countdown-remaining">{remainingText(remaining)}</div>
      )}
    </div>
  );
}
