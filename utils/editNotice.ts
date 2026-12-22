/** What sending an edited question does to the messages after it. Null when there are none. */
export function describeReplacedMessages(messages: readonly { id: string }[], editedMessageId: string): string | null {
  const index = messages.findIndex((message) => message.id === editedMessageId);
  const later = index < 0 ? 0 : messages.length - index - 1;
  if (!later) return null;
  const replaced = later === 1 ? 'the message after it' : `the ${later} messages after it`;
  return `Sending this edit replaces the question and ${replaced}. They stay saved until the new answer is complete. To keep them, cancel and use Branch instead.`;
}
