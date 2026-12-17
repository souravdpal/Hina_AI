import { ChatMode } from "./chat";

export type ChatCompletionRole = "system" | "user" | "assistant" | "tool";

export interface ChatCompletionMessage {
  role: ChatCompletionRole | (string & {});
  content: string;
  name?: string;
  tool_call_id?: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatCompletionMessage[];
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  stream?: boolean;
  stop?: string | string[];
}

export interface ChatCompletionChoice {
  index?: number;
  message: {
    role: string;
    content: string;
  };
  finish_reason?: string | null;
}

export interface ChatCompletionUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ChatCompletionResponse {
  id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices: ChatCompletionChoice[];
  usage?: ChatCompletionUsage;
}

export interface ChatCompletionChunk {
  id?: string;
  model?: string;
  choices: {
    index?: number;
    delta: {
      role?: string;
      content?: string;
    };
    finish_reason?: string | null;
  }[];
}

export interface AskAIParams {
  q: string;
  mode: ChatMode;
}

export interface ApiResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}
