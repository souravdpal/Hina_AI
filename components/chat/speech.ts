import type { ChatSettings } from "@/interface";

async function playBufferedAudio(response: Response) {
  const url = URL.createObjectURL(await response.blob());
  const audio = new Audio(url);
  await new Promise<void>((resolve, reject) => {
    audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
    audio.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Audio playback failed.")); };
    audio.play().catch((error: unknown) => {
      URL.revokeObjectURL(url);
      reject(error instanceof Error ? error : new Error("Audio playback failed."));
    });
  });
}

interface WavFormat {
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  format: number;
  blockAlign: number;
  dataOffset: number;
  dataLength: number;
}

function joinBytes(left: Uint8Array, right: Uint8Array) {
  const combined = new Uint8Array(left.byteLength + right.byteLength);
  combined.set(left);
  combined.set(right, left.byteLength);
  return combined;
}

function readWavHeader(bytes: Uint8Array): WavFormat | null {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (signature(0) !== "RIFF" || signature(8) !== "WAVE") throw new Error("Speech provider returned an invalid WAV file.");
  let format: Omit<WavFormat, "dataOffset" | "dataLength"> | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const name = signature(offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (name === "fmt ") {
      if (start + Math.min(size, 16) > bytes.length) return null;
      format = {
        format: view.getUint16(start, true),
        channels: view.getUint16(start + 2, true),
        sampleRate: view.getUint32(start + 4, true),
        blockAlign: view.getUint16(start + 12, true),
        bitsPerSample: view.getUint16(start + 14, true),
      };
    }
    if (name === "data") {
      if (!format) return null;
      if (!format.channels || !format.sampleRate || !format.blockAlign) throw new Error("WAV audio has invalid format details.");
      return { ...format, dataOffset: start, dataLength: size };
    }
    offset = start + size + (size % 2);
  }
  return null;
}

async function playPcmWav(response: Response, context: AudioContext, contextReady: Promise<void>) {
  if (!response.body) throw new Error("Speech response has no audio stream.");
  const reader = response.body.getReader();
  await contextReady;
  let headerBytes = new Uint8Array(0);
  let format: WavFormat | null = null;
  let pendingPcm = new Uint8Array(0);
  let bytesRemaining = Number.POSITIVE_INFINITY;
  let nextStart = context.currentTime + 0.04;
  let activeSources = 0;
  let inputEnded = false;
  let settled = false;
  let resolvePlayback: () => void = () => {};
  let rejectPlayback: (error: Error) => void = () => {};
  const playback = new Promise<void>((resolve, reject) => { resolvePlayback = resolve; rejectPlayback = reject; });

  const finishIfDone = () => {
    if (!settled && inputEnded && activeSources === 0) {
      settled = true;
      resolvePlayback();
    }
  };

  const scheduleFrames = (pcm: Uint8Array, frames: number) => {
    if (!format || frames <= 0) return;
    const { channels, sampleRate, bitsPerSample, blockAlign } = format;
    const bytesPerSample = bitsPerSample / 8;
    if (![8, 16, 24, 32].includes(bitsPerSample) || (format.format !== 1 && format.format !== 3)) {
      throw new Error("This WAV encoding is not supported for streamed playback.");
    }
    const audioBuffer = context.createBuffer(channels, frames, sampleRate);
    const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (let channel = 0; channel < channels; channel++) {
      const channelData = audioBuffer.getChannelData(channel);
      for (let frame = 0; frame < frames; frame++) {
        const offset = frame * blockAlign + channel * bytesPerSample;
        let sample: number;
        if (format.format === 3 && bitsPerSample === 32) {
          sample = view.getFloat32(offset, true);
        } else if (bitsPerSample === 8) {
          sample = (view.getUint8(offset) - 128) / 128;
        } else if (bitsPerSample === 16) {
          sample = view.getInt16(offset, true) / 32768;
        } else if (bitsPerSample === 24) {
          let integer = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
          if (integer & 0x800000) integer |= 0xff000000;
          sample = integer / 8388608;
        } else {
          sample = view.getInt32(offset, true) / 2147483648;
        }
        channelData[frame] = Math.max(-1, Math.min(1, sample));
      }
    }
    const source = context.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(context.destination);
    const startAt = Math.max(nextStart, context.currentTime + 0.02);
    activeSources++;
    nextStart = startAt + audioBuffer.duration;
    source.onended = () => { activeSources--; finishIfDone(); };
    source.start(startAt);
  };

  const appendPcm = (input: Uint8Array, final = false) => {
    if (!format || !input.length) return;
    const limited = Number.isFinite(bytesRemaining) ? input.subarray(0, bytesRemaining) : input;
    if (Number.isFinite(bytesRemaining)) bytesRemaining -= limited.length;
    pendingPcm = joinBytes(pendingPcm, limited);
    const frameBytes = format.blockAlign;
    const frameCount = Math.floor(pendingPcm.length / frameBytes);
    const readyFrames = final ? frameCount : Math.floor(frameCount / 4096) * 4096;
    if (!readyFrames) return;
    const readyBytes = readyFrames * frameBytes;
    scheduleFrames(pendingPcm.subarray(0, readyBytes), readyFrames);
    pendingPcm = pendingPcm.slice(readyBytes);
  };

  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (!next.value?.length) continue;
      if (!format) {
        headerBytes = joinBytes(headerBytes, next.value);
        format = readWavHeader(headerBytes);
        if (!format) {
          if (headerBytes.length > 1024 * 1024) throw new Error("Could not find the WAV audio data header.");
          continue;
        }
        bytesRemaining = format.dataLength;
        appendPcm(headerBytes.subarray(format.dataOffset));
        headerBytes = new Uint8Array(0);
      } else {
        appendPcm(next.value);
      }
    }
    if (!format) throw new Error("Speech provider returned an incomplete WAV file.");
    appendPcm(new Uint8Array(0), true);
    inputEnded = true;
    finishIfDone();
    await playback;
  } catch (cause) {
    settled = true;
    await reader.cancel().catch(() => {});
    throw cause instanceof Error ? cause : new Error("WAV playback failed.");
  }
}

async function playChunkedAudio(response: Response, context: AudioContext | null, contextReady: Promise<void> | null) {
  const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "audio/mpeg";
  if (mimeType === "audio/wav" && context && contextReady) return playPcmWav(response, context, contextReady);
  if (mimeType !== "audio/mpeg" || !response.body || typeof MediaSource === "undefined" || !MediaSource.isTypeSupported(mimeType)) {
    return playBufferedAudio(response);
  }

  const mediaSource = new MediaSource();
  const objectUrl = URL.createObjectURL(mediaSource);
  const audio = new Audio(objectUrl);
  const reader = response.body.getReader();

  await new Promise<void>((resolve, reject) => {
    let sourceBuffer: SourceBuffer | null = null;
    let reading = false;
    let ended = false;
    let started = false;
    let settled = false;
    const queue: Uint8Array[] = [];

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      if (error) {
        void reader.cancel().catch(() => {});
        reject(error);
      } else resolve();
    };

    const pump = async () => {
      if (reading || !sourceBuffer || settled) return;
      reading = true;
      try {
        while (!settled && !sourceBuffer.updating) {
          const chunk = queue.shift();
          if (chunk) {
            const data = new Uint8Array(chunk).buffer;
            sourceBuffer.appendBuffer(data);
            break;
          }
          if (ended) {
            if (mediaSource.readyState === "open") mediaSource.endOfStream();
            break;
          }
          const next = await reader.read();
          if (next.done) ended = true;
          else if (next.value) queue.push(next.value);
        }
      } catch (cause) {
        finish(cause instanceof Error ? cause : new Error("Could not stream audio playback."));
      } finally {
        reading = false;
      }
    };

    audio.onended = () => finish();
    audio.onerror = () => finish(new Error("Audio playback failed."));
    mediaSource.addEventListener("sourceopen", () => {
      try {
        sourceBuffer = mediaSource.addSourceBuffer(mimeType);
        sourceBuffer.mode = "sequence";
        sourceBuffer.addEventListener("updateend", () => {
          if (!started && sourceBuffer?.buffered.length) {
            started = true;
            audio.play().catch((cause: unknown) => finish(cause instanceof Error ? cause : new Error("Could not start audio playback.")));
          }
          void pump();
        });
        sourceBuffer.addEventListener("error", () => finish(new Error("The streamed audio could not be decoded.")));
        void pump();
      } catch (cause) {
        finish(cause instanceof Error ? cause : new Error("This browser could not start streamed audio."));
      }
    }, { once: true });
  });
}

export function speakWithDevice(text: string) {
  return new Promise<void>((resolve, reject) => {
    if (!("speechSynthesis" in window)) return reject(new Error("Speech is not available in this browser."));
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    utterance.voice = voices.find((voice) => /female|samantha|aria|jenny|zira|google.*english/i.test(voice.name))
      ?? voices.find((voice) => voice.lang.toLowerCase().startsWith("en"))
      ?? null;
    utterance.rate = 0.98;
    utterance.onend = () => resolve();
    utterance.onerror = () => reject(new Error("Device speech playback failed."));
    window.speechSynthesis.speak(utterance);
  });
}

export async function speakText(text: string, settings: ChatSettings): Promise<"device" | "cached" | "generated"> {
  if (settings.speechProvider === "browser") {
    await speakWithDevice(text);
    return "device";
  }
  const context = typeof AudioContext !== "undefined" ? new AudioContext() : null;
  const contextReady = context ? context.resume().catch(() => {}) : null;
  try {
    const response = await fetch("/api/audio/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(data.error || "Could not generate speech.");
    }
    const cached = response.headers.get("x-voice-cache") === "HIT";
    const fallbackResponse = response.clone();
    try {
      await playChunkedAudio(response, context, contextReady);
    } catch {
      if (context && contextReady && response.headers.get("content-type")?.startsWith("audio/wav")) {
        await playPcmWav(fallbackResponse, context, contextReady);
      } else {
        await playBufferedAudio(fallbackResponse);
      }
    }
    return cached ? "cached" : "generated";
  } finally {
    if (context && context.state !== "closed") await context.close().catch(() => {});
  }
}
