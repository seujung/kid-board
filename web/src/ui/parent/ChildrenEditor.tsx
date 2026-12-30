import { useEffect, useRef, useState } from "preact/hooks";
import type { ChildInfo } from "../../core/domain";
import type { BoardStore } from "../../store/boardStore";
import { Avatar, isPhotoAvatar } from "../avatar";
import { AVATAR_PHOTO_ERROR, processAvatarFile } from "../avatarPhoto";
import { MAX_PANELS } from "../board/BoardView";
import { themeNamed } from "../board/theme";
import { Confirm, DICTATION_HINT, ErrorLine, errorText } from "./common";

export const AVATARS = ["🐰", "🐻", "🐶", "🐱", "🐼", "🦊", "🐯", "🦁", "🐨", "🐸", "🐷", "🐵", "🐧", "🐥", "🦄", "🐳"];
export const THEME_CHOICES: { name: string; label: string }[] = [
  { name: "coral", label: "산호" },
  { name: "sky", label: "하늘" },
  { name: "mint", label: "민트" },
  { name: "lavender", label: "보라" },
  { name: "sunny", label: "해바라기" },
];

interface Draft {
  /** 새 자녀면 null입니다. */
  id: string | null;
  name: string;
  avatar: string;
  themeColor: string;
  order: number;
  calendarIds: string[];
}

function ChildForm(props: {
  store: BoardStore;
  draft: Draft;
  onHold?: (key: string, on: boolean) => void;
  onDone: () => void;
}) {
  const { store, onHold } = props;
  const [draft, setDraft] = useState(props.draft);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const albumInputRef = useRef<HTMLInputElement>(null);
  const name = draft.name.trim();
  const canSave = name.length > 0 && !busy && !photoBusy;

  useEffect(() => {
    const release = () => onHold?.("avatar-photo", false);
    window.addEventListener("focus", release);
    return () => {
      window.removeEventListener("focus", release);
      release();
    };
  }, [onHold]);

  const openPicker = (input: HTMLInputElement | null) => {
    if (!input || busy || photoBusy) return;
    onHold?.("avatar-photo", true);
    input.click();
  };

  const onPickPhoto = (e: Event) => {
    onHold?.("avatar-photo", false);
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files && input.files[0];
    input.value = "";
    if (!file) return;
    setPhotoBusy(true);
    setError(null);
    processAvatarFile(file)
      .then(
        (dataUrl) => setDraft((d) => ({ ...d, avatar: dataUrl })),
        () => setError(AVATAR_PHOTO_ERROR),
      )
      .then(() => setPhotoBusy(false));
  };

  const run = (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    work().then(
      () => {
        setBusy(false);
        props.onDone();
      },
      (err: unknown) => {
        setBusy(false);
        setError(errorText(err));
      },
    );
  };

  const save = () => {
    if (!canSave) return;
    run(() =>
      draft.id === null
        ? store.addChild(name, draft.avatar, draft.themeColor)
        : store.updateChild({
            id: draft.id,
            name,
            avatar: draft.avatar,
            themeColor: draft.themeColor,
            order: draft.order,
            calendarIds: draft.calendarIds,
          }),
    );
  };

  return (
    <div class="p-form">
      <div class="p-form-head">
        <button type="button" class="p-button" onClick={props.onDone}>
          취소
        </button>
        <div class="p-form-title">{draft.id === null ? "자녀 추가" : "자녀 수정"}</div>
        <button type="button" class="p-button primary" disabled={!canSave} onClick={save}>
          저장
        </button>
      </div>
      <ErrorLine text={error} />
      <label class="p-field">
        <span class="p-label">이름</span>
        <input
          class="p-input"
          type="text"
          value={draft.name}
          placeholder="이름"
          maxLength={20}
          onInput={(e) => setDraft({ ...draft, name: (e.currentTarget as HTMLInputElement).value })}
        />
        <span class="p-hint">{DICTATION_HINT}</span>
      </label>
      <div class="p-field">
        <span class="p-label">아바타</span>
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="user"
          class="p-hidden-input"
          onChange={onPickPhoto}
          onCancel={() => onHold?.("avatar-photo", false)}
        />
        <input
          ref={albumInputRef}
          type="file"
          accept="image/*"
          class="p-hidden-input"
          onChange={onPickPhoto}
          onCancel={() => onHold?.("avatar-photo", false)}
        />
        <div class="avatar-photo-row">
          <div class="avatar-preview" style={{ borderColor: themeNamed(draft.themeColor).accent }}>
            <Avatar value={draft.avatar} alt={draft.name || "아바타"} />
          </div>
          <div class="avatar-photo-actions">
            <button
              type="button"
              class="p-small-button"
              disabled={photoBusy}
              onClick={() => openPicker(cameraInputRef.current)}
            >
              {photoBusy ? "처리 중…" : "📷 사진 찍기"}
            </button>
            <button
              type="button"
              class="p-small-button"
              disabled={photoBusy}
              onClick={() => openPicker(albumInputRef.current)}
            >
              🖼️ 앨범에서 선택
            </button>
            {isPhotoAvatar(draft.avatar) && (
              <button
                type="button"
                class="p-small-button danger"
                disabled={photoBusy}
                onClick={() => setDraft({ ...draft, avatar: AVATARS[0] as string })}
              >
                사진 지우기
              </button>
            )}
          </div>
        </div>
        <div class="emoji-grid">
          {AVATARS.map((a) => (
            <button
              type="button"
              key={a}
              class={a === draft.avatar ? "emoji-choice on" : "emoji-choice"}
              aria-pressed={a === draft.avatar}
              onClick={() => setDraft({ ...draft, avatar: a })}
            >
              {a}
            </button>
          ))}
        </div>
      </div>
      <div class="p-field">
        <span class="p-label">테마 색</span>
        <div class="theme-choices">
          {THEME_CHOICES.map((t) => (
            <button
              type="button"
              key={t.name}
              class={t.name === draft.themeColor ? "theme-choice on" : "theme-choice"}
              aria-pressed={t.name === draft.themeColor}
              onClick={() => setDraft({ ...draft, themeColor: t.name })}
            >
              <span class="theme-swatch" style={{ background: themeNamed(t.name).accent }} />
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {draft.id !== null && (
        <button type="button" class="p-button danger" onClick={() => setConfirmDelete(true)}>
          이 자녀 삭제
        </button>
      )}
      {confirmDelete && draft.id !== null && (
        <Confirm
          title={`${props.draft.name}을(를) 삭제할까요?`}
          body="이 자녀의 할 일, 시각 설정, 완료 기록이 모두 지워져요."
          confirmLabel="삭제"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            const id = draft.id as string;
            run(() => store.deleteChild(id));
          }}
        />
      )}
    </div>
  );
}

/** 자녀 관리입니다. 추가, 수정, 삭제와 표시 순서 바꾸기를 합니다. */
export function ChildrenEditor({ store, onHold }: { store: BoardStore; onHold?: (key: string, on: boolean) => void }) {
  const [, setVersion] = useState(0);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => store.subscribe(() => setVersion((v) => v + 1)), [store]);
  const children = store.snapshot().children;

  if (editing) return <ChildForm store={store} draft={editing} onHold={onHold} onDone={() => setEditing(null)} />;

  const move = (from: number, to: number) => {
    setError(null);
    store.moveChild(from, to).catch((err: unknown) => setError(errorText(err)));
  };
  const edit = (c: ChildInfo) => setEditing({ ...c, calendarIds: c.calendarIds.slice() });
  const add = () =>
    setEditing({
      id: null,
      name: "",
      avatar: AVATARS[0] as string,
      themeColor: (THEME_CHOICES[0] as { name: string }).name,
      order: children.length,
      calendarIds: [],
    });

  return (
    <div class="p-section">
      <ErrorLine text={error} />
      <div class="p-list">
        {children.map((c, i) => (
          <div class="p-row" key={c.id}>
            <button type="button" class="p-row-main" onClick={() => edit(c)}>
              <span class="p-row-icon">
                <Avatar value={c.avatar} alt={c.name} className="inline-lg" />
              </span>
              <span class="p-row-title">{c.name}</span>
              <span class="theme-swatch small" style={{ background: themeNamed(c.themeColor).accent }} />
              {i >= MAX_PANELS && <span class="p-row-sub">보드에 안 보여요</span>}
            </button>
            <button
              type="button"
              class="p-icon-button"
              aria-label="위로"
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
            >
              ▲
            </button>
            <button
              type="button"
              class="p-icon-button"
              aria-label="아래로"
              disabled={i === children.length - 1}
              onClick={() => move(i, i + 1)}
            >
              ▼
            </button>
          </div>
        ))}
      </div>
      <button type="button" class="p-add" onClick={add}>
        ＋ 자녀 추가
      </button>
      <div class="p-footnote">보드에는 위에서부터 {MAX_PANELS}명만 보여요. ▲▼로 순서를 바꿀 수 있어요.</div>
    </div>
  );
}
