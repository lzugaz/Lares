/** False for a team member its group stands in for: it gets no row, unread count or dot. */
export function hasChatRow(chat: object & { listedUnderGroupId?: string | null }): boolean {
  return !chat.listedUnderGroupId;
}
