"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, AudioLines, Loader2, Mic, MicOff, Phone, PhoneOff, Settings2, Volume2 } from "lucide-react";
import type { ChatSettings } from "@/interface";
import { DEFAULT_CHAT_SETTINGS, normalizeChatSettings } from "./types";
import { speakText } from "./speech";
import { ai } from "./ai";

type ResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>>; resultIndex: number };
type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: ResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void; stop: () => void;
};
type RecognitionConstructor = new () => Recognition;
type WindowWithSpeech = Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };

export function VoiceCall() {
  const [settings, setSettings] = useState<ChatSettings>(DEFAULT_CHAT_SETTINGS);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Ready when you are");
  const [error, setError] = useState("");
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("");
  const [activity, setActivity] = useState("");
  const [approvalNeeded, setApprovalNeeded] = useState("");
  const [recordingFallback, setRecordingFallback] = useState(false);
  const recognitionRef = useRef<Recognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const activeRef = useRef(false);
  const busyRef = useRef(false);
  const conversationId = useRef("");

  useEffect(() => {
    conversationId.current = `voice-${Date.now()}`;
    fetch("/api/settings", { cache: "no-store" }).then((r) => r.json()).then((data) => {
      if (data?.ok) setSettings(normalizeChatSettings(data.settings ?? data));
    }).catch(() => {});
    return () => {
      activeRef.current = false;
      recognitionRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      window.speechSynthesis?.cancel();
    };
  }, []);

  const sendTurn = async (spoken: string) => {
    const query = spoken.trim();
    if (!query || busyRef.current) return;
    setTranscript(query);
    setBusy(true);
    busyRef.current = true;
    setStatus("Dione is thinking…");
    setActivity("");
    setApprovalNeeded("");
    setError("");
    try {
      const answer = await ai(query, "agentic", { id: conversationId.current, title: "Voice call" }, false, (event) => {
        if (event.type === "status") {
          setStatus(event.message);
          setActivity(event.message);
        } else if (event.type === "tool_start") {
          setActivity(event.label);
        } else if (event.type === "tool_result") {
          setActivity(event.label);
        } else if (event.type === "assistant_progress") {
          setActivity(event.message);
        } else if (event.type === "permission_request") {
          setApprovalNeeded(event.title);
          setActivity("Dione needs your approval in the chat workspace.");
        } else if (event.type === "task_state" && event.detail) {
          setActivity(event.detail);
        }
      }, "This is a voice interaction, but handle it as a full agentic task: use the relevant tools and multi-step workflows, preserve task progress, and complete authorized actions. Keep spoken replies concise. If an interactive artifact or approval is needed, create it through the normal tools and tell the user they can review it in the chat workspace.");
      setReply(answer);
      setStatus("Dione is speaking…");
      await speakText(answer, settings);
      setStatus(activeRef.current ? "Listening…" : "Ready when you are");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Voice call failed.");
      setStatus("Something went wrong");
    } finally {
      setBusy(false);
      busyRef.current = false;
      if (activeRef.current && recognitionRef.current) {
        try { recognitionRef.current.start(); } catch { /* already listening */ }
      }
    }
  };

  const startFallbackRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      throw new Error("Live speech recognition is unavailable, and this browser cannot record audio.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    streamRef.current = stream;
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;
    chunksRef.current = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setRecordingFallback(false);
      setStatus("Transcribing…");
      try {
        const form = new FormData();
        form.append("file", new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }), "voice.webm");
        const response = await fetch("/api/audio/transcriptions", { method: "POST", body: form });
        const data = await response.json() as { text?: string; error?: string };
        if (!response.ok || !data.text) throw new Error(data.error || "Could not transcribe recording.");
        await sendTurn(data.text);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Transcription failed.");
        setStatus("Ready when you are");
      }
    };
    recorder.start();
    setRecordingFallback(true);
    setStatus("Recording — tap again to send");
  };

  const startCall = async () => {
    if (active) {
      activeRef.current = false;
      setActive(false);
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      setRecordingFallback(false);
      setStatus("Call ended");
      return;
    }
    setError("");
    const speechWindow = window as WindowWithSpeech;
    const RecognitionAPI = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    try {
      activeRef.current = true;
      setActive(true);
      if (!RecognitionAPI) {
        await startFallbackRecording();
        return;
      }
      const recognition = new RecognitionAPI();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = "en-US";
      recognition.onresult = (event) => {
        const latest = event.results[event.results.length - 1]?.[0]?.transcript;
        if (latest?.trim()) {
          recognition.stop();
          void sendTurn(latest);
        }
      };
      recognition.onerror = (event) => {
        if (event.error !== "no-speech" && event.error !== "aborted") setError(`Microphone recognition: ${event.error}`);
      };
      recognition.onend = () => {
        if (activeRef.current && !busyRef.current && !recordingFallback) {
          try { recognition.start(); } catch { /* restarted by a pending turn */ }
        }
      };
      recognitionRef.current = recognition;
      recognition.start();
      setStatus("Listening…");
    } catch (cause) {
      activeRef.current = false;
      setActive(false);
      setError(cause instanceof Error ? cause.message : "Could not start the microphone.");
      setStatus("Ready when you are");
    }
  };

  const handleMic = async () => {
    if (recordingFallback && recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
      return;
    }
    if (active && recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    if (active && !recognitionRef.current) {
      setError("");
      try { await startFallbackRecording(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Could not start recording."); }
      return;
    }
    await startCall();
  };

  return <main className="flex min-h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
    <header className="flex h-14 items-center justify-between border-b border-zinc-200 dark:border-zinc-800 px-4 sm:px-8">
      <Link href="/" className="inline-flex items-center gap-2 text-sm text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white"><ArrowLeft className="h-4 w-4" />Back to chat</Link>
      <div className="flex items-center gap-2"><AudioLines className="h-4 w-4 text-violet-500"/><span className="text-sm font-semibold">Dione voice call</span></div>
      <Link href="/?settings=voice" title="Voice settings" className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"><Settings2 className="h-4 w-4" /></Link>
    </header>
    <section className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-8 px-5 py-10 text-center">
      <div className={`flex h-36 w-36 items-center justify-center rounded-full border border-violet-200 bg-violet-100 text-violet-700 shadow-lg shadow-violet-500/10 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300 ${busy ? "animate-pulse" : active ? "ring-8 ring-violet-500/10" : ""}`}><AudioLines className="h-14 w-14" /></div>
      <div><h1 className="text-2xl font-semibold">Talk with Dione</h1><p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">{status}</p></div>
      <div className="flex items-center gap-3">
        <button onClick={() => void handleMic()} disabled={busy && !recordingFallback} title={recordingFallback ? "Stop and transcribe" : active ? "Stop listening" : "Start voice call"} className="flex h-14 w-14 items-center justify-center rounded-full bg-violet-600 text-white shadow-lg shadow-violet-600/20 hover:bg-violet-500 disabled:opacity-50">{busy && !recordingFallback ? <Loader2 className="h-6 w-6 animate-spin" /> : recordingFallback || active ? <Mic className="h-6 w-6" /> : <Phone className="h-6 w-6" />}</button>
        {active && <button onClick={() => void startCall()} title="End call" className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-600 text-white hover:bg-rose-500"><PhoneOff className="h-5 w-5" /></button>}
        {settings.speechProvider === "browser" && <span className="flex h-12 w-12 items-center justify-center rounded-full border border-zinc-200 text-zinc-500 dark:border-zinc-700"><Volume2 className="h-5 w-5" /></span>}
      </div>
      <p className="max-w-md text-xs text-zinc-400">{recordingFallback ? "Tap the microphone again to finish recording and send it for transcription." : "Microphone access is only used while a call is active. Speak naturally; Dione can use her agentic tools and reply aloud."}</p>
      {activity && <p aria-live="polite" className="max-w-lg text-xs text-violet-600 dark:text-violet-300">{activity}</p>}
      {approvalNeeded && <div role="status" className="max-w-lg rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-200">
        {approvalNeeded} <Link href={`/?conversation=${encodeURIComponent(conversationId.current)}`} className="ml-1 font-semibold underline underline-offset-2">Open the chat workspace to review</Link>.
      </div>}
      {(transcript || reply) && <div className="w-full space-y-3 text-left">
        {transcript && <div className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-400">You</div><p className="whitespace-pre-wrap text-sm">{transcript}</p></div>}
        {reply && <div className="rounded-2xl border border-violet-200 bg-violet-50/60 p-4 dark:border-violet-500/20 dark:bg-violet-950/20"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-violet-500">Dione</div><p className="whitespace-pre-wrap text-sm">{reply}</p></div>}
        {reply && <Link href={`/?conversation=${encodeURIComponent(conversationId.current)}`} className="inline-flex text-xs font-medium text-violet-600 underline underline-offset-2 dark:text-violet-300">View this task and its interactive results in chat</Link>}
      </div>}
      {error && <div role="alert" className="max-w-lg rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/20 dark:text-rose-300">{error}</div>}
      <p className="text-xs text-zinc-400">Voice: {settings.speechProvider === "kokoro" ? `Local Kokoro · ${settings.speechQuality}` : settings.speechProvider === "browser" ? "Device voice" : "API voice"} · {settings.speechVoice}</p>
    </section>
  </main>;
}
