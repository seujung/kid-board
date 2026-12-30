export function isPhotoAvatar(value: string): boolean {
  return value.startsWith("data:image/");
}

/**
 * 자녀 아바타를 렌더링합니다.
 * 사진 데이터 URL(`data:image/...`)이면 `<img>`로, 이모지 문자열이면 텍스트로 보여 줍니다.
 */
export function Avatar({ value, alt, className }: { value: string; alt?: string; className?: string }) {
  if (isPhotoAvatar(value)) {
    return <img class={className ? `avatar-photo ${className}` : "avatar-photo"} src={value} alt={alt ?? ""} />;
  }
  return <>{value}</>;
}
