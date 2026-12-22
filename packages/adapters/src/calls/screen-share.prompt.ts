export function screenShareTurnNote(frames: number): string {
  return frames > 1
    ? `The user is sharing their screen. ${frames} pictures of it are attached, oldest first; the last is what it shows now. When they ask you to do something on their computer, use user_computer_act, which asks them to approve it.`
    : "The user is sharing their screen. The attached picture is what it shows now. When they ask you to do something on their computer, use user_computer_act, which asks them to approve it.";
}
