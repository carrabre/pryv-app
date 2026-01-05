export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface ChatRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  piiParameters?: Record<string, string>;
}

export interface UserRecord {
  id: string;
  pushTokens: string[];
  chats: Record<string, ChatRecord>;
}

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface JobRecord {
  id: string;
  requestId: string;
  userId: string;
  chatId: string;
  status: JobStatus;
  createdAt: number;
  updatedAt: number;
  assistantMessageId: string;
  output: string;
  error?: string;
}

export interface StateFile {
  users: Record<string, UserRecord>;
  jobs: Record<string, JobRecord>;
}


