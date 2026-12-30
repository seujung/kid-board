import { expect, test } from "@playwright/test";
import { DEFAULT_WORKER_URL as WORKER_URL } from "../../src/core/calendar";
import { SHOTS, open, panel } from "./support";

test("google calendar login, multi-select per child, and today agenda", async ({ page }) => {
  let eventsMode: "withEvents" | "empty" | "expired" = "withEvents";

  await page.route(`${WORKER_URL}/**`, async (route) => {
    const url = new URL(route.request().url());
    const headers = { "access-control-allow-origin": "*" };

    if (url.pathname === "/auth/poll") {
      return route.fulfill({
        json: { status: "ready", sessionToken: "sess-token-1", email: "parent@example.com" },
        headers,
      });
    }
    if (url.pathname === "/calendars") {
      return route.fulfill({
        json: {
          email: "parent@example.com",
          calendars: [
            { id: "cal-family", summary: "가족 일정", color: "#2f6fb3", primary: true },
            { id: "cal-piano", summary: "피아노 학원", color: "#d94040", primary: false },
          ],
        },
        headers,
      });
    }
    if (url.pathname === "/events") {
      if (eventsMode === "expired") {
        return route.fulfill({ status: 401, json: { error: "reauth_required" }, headers });
      }
      if (eventsMode === "empty") {
        return route.fulfill({ json: { events: [], fetchedAt: Date.now() }, headers });
      }
      return route.fulfill({
        json: {
          fetchedAt: Date.now(),
          events: [
            {
              id: "ev-trip",
              calendarId: "cal-family",
              title: "현장 학습",
              start: "2026-12-29",
              end: "2026-12-30",
              allDay: true,
            },
            {
              id: "ev-past",
              calendarId: "cal-family",
              title: "지난 일정",
              start: "2026-12-29T10:00:00+09:00",
              end: "2026-12-29T11:00:00+09:00",
              allDay: false,
            },
            {
              id: "ev-piano",
              calendarId: "cal-piano",
              title: "피아노 학원",
              start: "2026-12-29T15:00:00+09:00",
              end: "2026-12-29T16:00:00+09:00",
              allDay: false,
            },
            {
              id: "ev-family",
              calendarId: "cal-family",
              title: "치과 예약",
              start: "2026-12-29T17:30:00+09:00",
              end: "2026-12-29T18:00:00+09:00",
              allDay: false,
            },
          ],
        },
        headers,
      });
    }
    return route.fulfill({ status: 404, json: { error: "not_found" }, headers });
  });

  // window.open이 팝업을 열지 않아도 폴링이 완료되도록 null이 아닌 더미 객체를 돌려줍니다.
  await page.addInitScript(() => {
    window.open = () => ({ closed: false } as Window);
  });

  await open(page, "2026-12-29T14:45:00+09:00");

  // 초기에는 일정이 없으므로 기존 "잘 준비까지" 카운트다운이 보입니다.
  await expect(panel(page, 0).locator(".countdown-label")).toHaveText("잘 준비까지");
  await expect(panel(page, 1).locator(".countdown-label")).toHaveText("잘 준비까지");

  // 부모 모드 → 구글 캘린더
  await page.locator(".settings-button").click();
  await page.getByRole("button", { name: /구글 캘린더/ }).click();

  // Worker 주소를 앱에 넣었으므로 주소 입력란 없이 로그인 버튼만 보입니다.
  await expect(page.locator('input[type="url"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Google 로그인" }).click();

  // 폴링으로 로그인 완료 후 계정과 캘린더 목록이 표시됩니다.
  await expect(page.getByText("parent@example.com")).toBeVisible();
  await expect(page.getByText("자녀별 표시할 캘린더 (복수 선택)")).toBeVisible();

  // 첫째에게 '가족 일정'과 '피아노 학원' 두 캘린더를 모두 선택합니다.
  const firstChildGroup = page.locator(".cal-child-group").filter({ hasText: "🐰 첫째" });
  await firstChildGroup.getByRole("button", { name: /가족 일정/ }).click();
  await firstChildGroup.getByRole("button", { name: /피아노 학원/ }).click();

  // 부모 모드를 닫고 보드로 돌아옵니다.
  await page.getByRole("button", { name: "보드로 돌아가기" }).click();

  // 첫째의 카운트다운 카드에 끝나지 않은 가까운 일정 2개가 보이고, 곧 다가오는 일정이 강조됩니다.
  const card = panel(page, 0).locator(".countdown-card");
  await expect(card.locator(".agenda-title")).toHaveText(["피아노 학원", "치과 예약"]);
  await expect(card.locator(".agenda-time")).toHaveText(["오후 3:00", "오후 5:30"]);
  await expect(card.locator(".agenda-more")).toHaveText("일정 1개 더");
  await expect(card.locator(".countdown-label")).toHaveText("잘 준비까지");
  await expect(card.locator(".agenda-item.soon")).toHaveCount(1);
  await expect(card.locator(".agenda-item").nth(0)).toHaveClass(/soon/);
  await expect(card.locator(".agenda-soon")).toHaveText("15분 후");
  await expect(card.locator(".agenda-item").nth(1)).toHaveClass(/secondary/);
  await expect(card.locator(".agenda-item").nth(1)).not.toHaveClass(/soon/);
  await page.screenshot({ path: `${SHOTS}/board-agenda.png` });

  // 카드 높이와 할 일 카드 크기는 일정이 없는 둘째 패널과 같고(124px), 내용이 카드를 넘지 않습니다.
  const heights = await page.locator(".countdown-card").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(heights[0]).toBe(124);
  expect(heights[0]).toBe(heights[1]);
  expect(await card.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await expect(page.locator(".task-grid.dense")).toHaveCount(0);

  // 설정에서 강조 시작 시간을 "10분 전"으로 바꾸면 15분 남은 일정은 일반 1순위(.primary)로 바뀝니다.
  await page.locator(".settings-button").click();
  await page.getByRole("button", { name: /구글 캘린더/ }).click();
  await page.getByRole("radio", { name: "10분 전" }).click();
  await page.getByRole("button", { name: "보드로 돌아가기" }).click();
  await expect(card.locator(".agenda-item.soon")).toHaveCount(0);
  await expect(card.locator(".agenda-item").nth(0)).toHaveClass(/primary/);
  await expect(card.locator(".agenda-item").nth(1)).toHaveClass(/secondary/);

  // 캘린더를 선택하지 않은 둘째 패널은 기존 카드를 유지합니다.
  await expect(panel(page, 1).locator(".agenda-item")).toHaveCount(0);
  await expect(panel(page, 1).locator(".progress")).toHaveCount(1);

  // 둘째의 캘린더를 켜고 끄면 일정을 다시 가져옵니다.
  const toggleSecond = async () => {
    await page.locator(".settings-button").click();
    await page.getByRole("button", { name: /구글 캘린더/ }).click();
    const group = page.locator(".cal-child-group").filter({ hasText: "🐻 둘째" });
    await group.getByRole("button", { name: /가족 일정/ }).click();
    await page.getByRole("button", { name: "보드로 돌아가기" }).click();
  };
  eventsMode = "empty";
  await toggleSecond();
  await expect(page.locator(".agenda-item")).toHaveCount(0);
  await expect(panel(page, 0).locator(".progress")).toHaveCount(1);

  // 로그인이 만료되면 캘린더를 고른 자녀의 패널에서 알려 줍니다.
  eventsMode = "expired";
  await toggleSecond();
  await expect(panel(page, 0).locator(".agenda-expired")).toBeVisible();
  await expect(panel(page, 1).locator(".agenda-expired")).toHaveCount(0);
});
