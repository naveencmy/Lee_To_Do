// ═══════════════════════════════════════════════════════════════
// useAI Hook — AI Assistant state with text and voice input
// ═══════════════════════════════════════════════════════════════
import { useState, useRef, useCallback, useEffect } from 'react';
import { aiApi } from '../utils/api.js';

const MAX_MESSAGE_LENGTH = 2000;

export function useAI(onMutation, onTranscriptReady) {
  const [messages, setMessages] = useState([
    {
      role: 'bot',
      content: 'Hey! I\'m **Lee**, your AI task assistant. Try commands like:\n\n• "Add a task to submit ML assignment by Friday"\n• "Move the database project to urgent"\n• "Give me my weekly summary"\n• "What tasks are overdue?"\n\nI can also listen to your voice! 🎙️',
      type: 'conversation',
    },
  ]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const finalTranscriptRef = useRef('');
  const latestTranscriptRef = useRef('');
  const isManualStopRef = useRef(false);
  const onTranscriptReadyRef = useRef(onTranscriptReady);

  useEffect(() => {
    onTranscriptReadyRef.current = onTranscriptReady;
  }, [onTranscriptReady]);

  useEffect(() => {
    return () => {
      isManualStopRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore cleanup errors if recognition already stopped
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  // ── Send a text message ──
  const sendMessage = useCallback(async (text) => {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!trimmed || isLoading) return;
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          content: `Message is too long (${trimmed.length} chars). Please keep it under ${MAX_MESSAGE_LENGTH} characters.`,
          type: 'error',
        },
      ]);
      return;
    }

    const userMsg = { role: 'user', content: trimmed, type: 'user' };
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const response = await aiApi.chat(trimmed);

      if (response.type === 'mutation') {
        const botMsg = {
          role: 'bot',
          content: response.message,
          type: 'mutation',
        };
        setMessages((prev) => [...prev, botMsg]);
        // Trigger task refresh in parent
        if (onMutation) onMutation();
      } else {
        const botMsg = {
          role: 'bot',
          content: response.message,
          type: 'conversation',
        };
        setMessages((prev) => [...prev, botMsg]);
      }
    } catch (err) {
      const errorMsg = {
        role: 'bot',
        content: `Sorry, I encountered an error: ${err.message}. Please try again.`,
        type: 'error',
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
    }
  }, [isLoading, onMutation]);

  // ── Voice Input: High-accuracy MediaRecorder -> Groq Whisper STT (with Web Speech fallback) ──
  const startWebSpeechFallback = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'bot',
          content: '🎙️ Voice input is not supported in this browser. Please use Chrome, Edge, or Safari.',
          type: 'conversation',
        },
      ]);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.continuous = true;

    finalTranscriptRef.current = '';
    latestTranscriptRef.current = '';
    isManualStopRef.current = false;

    recognition.onstart = () => setIsRecording(true);

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const piece = result[0]?.transcript || '';
        if (result.isFinal) {
          finalTranscriptRef.current = `${finalTranscriptRef.current} ${piece}`.trim();
        } else {
          interim += piece;
        }
      }
      latestTranscriptRef.current = `${finalTranscriptRef.current} ${interim}`.trim();
    };

    recognition.onerror = (event) => {
      if (event.error === 'no-speech' && !isManualStopRef.current) return;
      isManualStopRef.current = true;
      setIsRecording(false);
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setMessages((prev) => [
          ...prev,
          { role: 'bot', content: `🎙️ Voice recognition error: ${event.error}.`, type: 'conversation' },
        ]);
      }
    };

    recognition.onend = () => {
      if (!isManualStopRef.current) {
        try {
          recognition.start();
          return;
        } catch {
          // Fall through
        }
      }
      setIsRecording(false);
      const transcript = (latestTranscriptRef.current || finalTranscriptRef.current).trim();
      finalTranscriptRef.current = '';
      latestTranscriptRef.current = '';
      if (transcript && onTranscriptReadyRef.current) {
        onTranscriptReadyRef.current(transcript);
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
  }, []);

  const startVoiceInput = useCallback(async () => {
    if (isTranscribing) return;

    // Stop active recording when user clicks the button again
    if (isRecording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        return;
      }
      isManualStopRef.current = true;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
      return;
    }

    // Prefer MediaRecorder + Groq Whisper for high-accuracy STT
    if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];

        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = async () => {
          setIsRecording(false);
          if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => t.stop());
            mediaStreamRef.current = null;
          }

          const audioBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          audioChunksRef.current = [];
          if (audioBlob.size < 500) return;

          setIsTranscribing(true);
          try {
            const data = await aiApi.transcribe(audioBlob);
            const transcript = (data?.text || '').trim();
            if (transcript && onTranscriptReadyRef.current) {
              onTranscriptReadyRef.current(transcript);
            }
          } catch (err) {
            setMessages((prev) => [
              ...prev,
              {
                role: 'bot',
                content: `🎙️ Transcription failed (${err.message}). Make sure GROQ_API_KEY is set on the worker.`,
                type: 'error',
              },
            ]);
          } finally {
            setIsTranscribing(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        return;
      } catch (err) {
        console.warn('MediaRecorder unavailable, falling back to Web Speech API:', err.message);
      }
    }

    startWebSpeechFallback();
  }, [isRecording, isTranscribing, startWebSpeechFallback]);

  // ── Clear messages ──
  const clearMessages = useCallback(() => {
    setMessages([
      {
        role: 'bot',
        content: 'Chat cleared! How can I help you? 😊',
        type: 'conversation',
      },
    ]);
  }, []);

  return {
    messages,
    isLoading,
    isRecording,
    isTranscribing,
    sendMessage,
    startVoiceInput,
    clearMessages,
  };
}
